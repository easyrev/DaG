import { strToU8, zipSync, type Zippable } from 'fflate';
import type { Assistant, ExportAttachment, ExportMessage } from '../dag/extract';
import { prepareFiles, downloadFile } from './export-files';
import { uiText } from '../dag/locale';

export interface ZipExportOptions {
  title: string;
  assistant: Assistant;
  messages: ExportMessage[];
  sourceUrl?: string;
  exportedAt?: string;
  fetcher?: typeof fetch;
}

export interface ZipExportResult {
  blob: Blob;
  filename: string;
  savedFiles: number;
  failedFiles: number;
  lookupFailed: boolean;
  totalImages: number;
  savedImages: number;
  failedImages: number;
}

interface MaterializedImage {
  bytes: Uint8Array;
  ext: string;
}

interface AttachmentManifestEntry {
  path: string;
  turn: number;
  role: ExportMessage['role'];
  alt: string;
}

export function ownBytes(view: ArrayLike<number>): Uint8Array {
  // Always allocate in the current realm so fflate's `instanceof Uint8Array`
  // check succeeds even when Firefox returns a cross-compartment ArrayBuffer.
  const copy = new Uint8Array(view.length);
  try {
    copy.set(view);
  } catch {
    for (let i = 0; i < view.length; i++) copy[i] = view[i];
  }
  return copy;
}

function safeFolderName(title: string) {
  const cleaned = Array.from(title, (ch) => (ch.charCodeAt(0) < 32 ? '_' : ch))
    .join('')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 100)
    .trim();
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'conversation';
}

function sniffImageExt(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'jpg';
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  )
    return 'gif';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return 'webp';
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70 &&
    bytes[8] === 0x61 &&
    bytes[9] === 0x76 &&
    bytes[10] === 0x69 &&
    (bytes[11] === 0x66 || bytes[11] === 0x73)
  )
    return 'avif';
  const head = new TextDecoder().decode(bytes.subarray(0, 256)).trimStart();
  if (/^(?:<\?xml[\s\S]{0,120})?<svg[\s>]/i.test(head)) return 'svg';
  return null;
}

function extFromMime(mime: string): string | null {
  const normalized = mime.split(';')[0].trim().toLowerCase();
  const map: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
    'image/svg+xml': 'svg',
  };
  return map[normalized] ?? null;
}

function extFromUrl(src: string): string | null {
  try {
    const pathname = new URL(src).pathname;
    const match = /\.(png|jpe?g|webp|gif|avif|svg)$/i.exec(pathname);
    if (!match) return null;
    const ext = match[1].toLowerCase();
    return ext === 'jpeg' ? 'jpg' : ext;
  } catch {
    return null;
  }
}

function decodeDataUrl(dataUrl: string): MaterializedImage | null {
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/i.exec(dataUrl);
  if (!match) return null;
  const mime = (match[1] ?? '').trim().toLowerCase();
  const isBase64 = Boolean(match[2]);
  const payload = match[3] ?? '';
  try {
    let bytes: Uint8Array;
    if (isBase64) {
      const binary = atob(payload.replace(/\s+/g, ''));
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    } else {
      bytes = ownBytes(strToU8(decodeURIComponent(payload)));
    }
    if (!bytes.length) return null;
    const ext = sniffImageExt(bytes) ?? extFromMime(mime);
    if (!ext) return null;
    return { bytes, ext };
  } catch {
    return null;
  }
}

async function fetchImage(
  src: string,
  fetcher: typeof fetch,
  credentials: RequestCredentials,
): Promise<MaterializedImage | null> {
  try {
    const res = await fetcher(src, { credentials });
    if (!res.ok) return null;
    const bytes = ownBytes(new Uint8Array(await res.arrayBuffer()));
    if (!bytes.length) return null;
    const mime = res.headers?.get?.('content-type') ?? '';
    const sniffed = sniffImageExt(bytes);
    const fromMime = extFromMime(mime);
    // Reject HTML login redirects or JSON error payloads returned with HTTP 200.
    if (!sniffed && !fromMime) return null;
    return { bytes, ext: sniffed ?? fromMime ?? extFromUrl(src) ?? 'png' };
  } catch {
    return null;
  }
}

async function materializeImage(
  attachment: ExportAttachment,
  fetcher: typeof fetch,
): Promise<MaterializedImage | null> {
  if (/^data:image\//i.test(attachment.src)) {
    return decodeDataUrl(attachment.src);
  }
  if (/^(?:https?|blob):/i.test(attachment.src)) {
    const withCreds = await fetchImage(attachment.src, fetcher, 'include');
    if (withCreds) return withCreds;
    if (/^https?:/i.test(attachment.src)) {
      const withoutCreds = await fetchImage(attachment.src, fetcher, 'omit');
      if (withoutCreds) return withoutCreds;
    }
  }
  if (attachment.dataUrl) {
    return decodeDataUrl(attachment.dataUrl);
  }
  return null;
}

function webUrlOf(src: string) {
  try {
    const u = new URL(src);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

function formatFrontmatter(
  title: string,
  assistant: Assistant,
  sourceUrl: string,
  exportedAt: string,
  messageCount: number,
  attachments: AttachmentManifestEntry[],
) {
  const lines = [
    '---',
    `title: ${JSON.stringify(title)}`,
    `assistant: ${assistant}`,
    ...(sourceUrl ? [`source: ${JSON.stringify(sourceUrl)}`] : []),
    `exported_at: ${JSON.stringify(exportedAt)}`,
    `messages: ${messageCount}`,
  ];
  if (attachments.length) {
    lines.push('attachments:');
    for (const item of attachments) {
      lines.push(`  - path: ${JSON.stringify(item.path)}`);
      lines.push(`    turn: ${item.turn}`);
      lines.push(`    role: ${item.role}`);
      lines.push(`    alt: ${JSON.stringify(item.alt)}`);
    }
  }
  lines.push('---', '');
  return lines.join('\n');
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const current = next++;
      results[current] = await worker(items[current]);
    }
  });
  await Promise.all(runners);
  return results;
}

export async function buildConversationZip({
  title,
  assistant,
  messages,
  sourceUrl = globalThis.location?.href ?? '',
  exportedAt = new Date().toISOString(),
  fetcher = fetch,
}: ZipExportOptions): Promise<ZipExportResult> {
  const folder = safeFolderName(title);
  const withFiles = import.meta.env.MODE !== 'firefox' && assistant !== 'Claude';
  // Keep temporary download URLs out of the original messages and other formats.
  messages = messages.map((m) => ({
    ...m,
    files: withFiles ? m.files?.map((f) => ({ ...f })) : undefined,
  }));
  const lookupFailed = withFiles && !(await prepareFiles(assistant, messages, fetcher));
  const sources = [
    ...new Set(messages.flatMap((m) => m.files?.flatMap((f) => (f.src ? [f.src] : [])) ?? [])),
  ];
  const downloads = await mapWithConcurrency(sources, 3, (src) =>
    downloadFile(src, assistant, fetcher),
  );
  const fileData = new Map(sources.map((src, i) => [src, downloads[i]]));
  const paths = new Map<string, string>();
  let savedFiles = 0,
    failedFiles = 0;
  const uniqueSources: ExportAttachment[] = [];
  const sourceIndex = new Map<string, number>();

  let totalImages = 0;
  for (const msg of messages) {
    for (const att of msg.attachments ?? []) {
      totalImages++;
      const key = att.src || att.dataUrl || '';
      if (key && !sourceIndex.has(key)) {
        sourceIndex.set(key, uniqueSources.length);
        uniqueSources.push(att);
      }
    }
  }

  const fetched = await mapWithConcurrency(uniqueSources, 4, (att) =>
    materializeImage(att, fetcher),
  );
  const materializedByKey = new Map<string, MaterializedImage | null>();
  uniqueSources.forEach((att, i) => {
    materializedByKey.set(att.src || att.dataUrl || '', fetched[i]);
  });

  const savedPathByKey = new Map<string, string>();
  const zipEntries: Zippable = {};
  const manifest: AttachmentManifestEntry[] = [];
  const seenManifestPaths = new Set<string>();
  let savedImages = 0;
  let failedImages = 0;

  const sections = messages.map((msg, msgIdx) => {
    const turnNumber = msgIdx + 1;
    const heading = '## ' + (msg.role === 'user' ? uiText('You', '你') : assistant);
    const attachments = msg.attachments ?? [];
    if (!attachments.length && !msg.files?.length) {
      return heading + '\n\n' + msg.markdown;
    }

    let body = msg.zipMarkdown ?? msg.markdown;
    let imgCounter = 0;
    for (let i = 0; i < attachments.length; i++) {
      const att = attachments[i];
      const key = att.src || att.dataUrl || '';
      const media = materializedByKey.get(key) ?? null;
      const token = `dag-attachment:${i}`;

      if (media) {
        let relPath = savedPathByKey.get(key);
        if (!relPath) {
          imgCounter++;
          const turnLabel = String(turnNumber).padStart(2, '0');
          relPath = `attachments/${turnLabel}-${msg.role}-${imgCounter}.${media.ext}`;
          savedPathByKey.set(key, relPath);
          zipEntries[`${folder}/${relPath}`] = [ownBytes(media.bytes), { level: 0 }];
        }
        savedImages++;
        if (!seenManifestPaths.has(relPath)) {
          seenManifestPaths.add(relPath);
          manifest.push({ path: relPath, turn: turnNumber, role: msg.role, alt: att.alt });
        }
        body = body.replaceAll(`(${token})`, `(./${relPath})`);
      } else {
        failedImages++;
        const fallbackUrl = webUrlOf(att.src);
        if (fallbackUrl) {
          body = body.replaceAll(`(${token})`, `(${fallbackUrl})`);
        } else {
          const unavailable = uiText(
            `[Image unavailable: ${att.alt}]`,
            `[图片未能下载：${att.alt}]`,
          );
          body = body.replace(
            new RegExp(`!\\[[^\\]]*\\]\\(${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`, 'g'),
            unavailable,
          );
        }
      }
    }
    for (const [index, file] of (msg.files ?? []).entries()) {
      const src = file.src ?? '';
      const bytes = fileData.get(src);
      const name = file.name.replace(/[\r\n]/g, ' ').replace(/[\\[\]]/g, '\\$&');
      let link: string;

      if (bytes) {
        let path = paths.get(src);
        if (!path) {
          const safe = safeFolderName(file.name).replace(/[\s#%()[\]`]/g, '_');
          const turn = String(turnNumber).padStart(2, '0');
          path = `attachments/${turn}-${msg.role}-${index + 1}-${safe}`;
          paths.set(src, path);
          zipEntries[folder + '/' + path] = [ownBytes(bytes), { level: 0 }];
          manifest.push({ path, turn: turnNumber, role: msg.role, alt: file.name });
        }
        savedFiles++;
        link = '[' + name + '](./' + path + ')';
      } else {
        failedFiles++;
        link = uiText('[File unavailable: ' + name + ']', '[附件未能下载：' + name + ']');
      }
      const marker = '(' + src + ')';
      if (src && body.includes(marker)) {
        body = body.replaceAll(marker, () => (bytes ? '(./' + paths.get(src) + ')' : ' ' + link));
      } else body = (body + '\n\n' + link).trim();
    }
    return heading + '\n\n' + body;
  });

  const frontmatter = formatFrontmatter(
    title,
    assistant,
    sourceUrl,
    exportedAt,
    messages.length,
    manifest,
  );
  const fullMarkdown = `${frontmatter}# ${title}\n\n${sections.join('\n\n')}\n`;
  zipEntries[`${folder}/conversation.md`] = [ownBytes(strToU8(fullMarkdown)), { level: 6 }];

  const zipped = zipSync(zipEntries);
  const bytes = new Uint8Array(zipped.byteLength);
  bytes.set(zipped);
  return {
    blob: new Blob([bytes], { type: 'application/zip' }),
    filename: `${title}.zip`,
    savedFiles,
    failedFiles,
    lookupFailed,
    totalImages,
    savedImages,
    failedImages,
  };
}
