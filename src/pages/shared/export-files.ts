import type { Assistant, ExportMessage } from '../dag/extract';
import { readFiles, replyFiles, responseId } from '../dag/history-data';

type FileRef = NonNullable<ExportMessage['files']>[number];

export function fileCards(root: HTMLElement): FileRef[] {
  if (import.meta.env.MODE === 'firefox') return [];
  const files: FileRef[] = [];
  for (const card of root.querySelectorAll<HTMLElement>(
    'user-query-file-preview .new-file-preview-file, [data-testid="file-thumbnail"]:not(:has(img)), [data-testid="attachment-file"], a[download], a[href^="sandbox:/mnt/data/"], a[href*="contribution.usercontent.google.com/download?"], a[href*="files.oaiusercontent.com/"], a[href*="/backend-api/estuary/content?"]',
  )) {
    if (card.closest('[hidden],[inert],[data-dag-ui],pre,code')) continue;
    const link = card instanceof HTMLAnchorElement ? card : card.querySelector('a[href]');
    const src = link instanceof HTMLAnchorElement ? link.href : '';
    let name =
      card.getAttribute('download') ||
      card.getAttribute('title') ||
      card.ariaLabel ||
      card.textContent?.trim();
    if (src) {
      let url: URL;
      try {
        url = new URL(src);
      } catch {
        continue;
      }
      const leaf = url.pathname.split('/').pop() || '';
      try {
        name =
          url.searchParams.get('filename') ||
          link?.getAttribute('download') ||
          (/\.[\w-]{1,12}$/.test(leaf) ? decodeURIComponent(leaf) : name);
      } catch {
        /* Use the visible label for malformed URLs. */
      }
    }
    if (
      name &&
      !/\.(?:png|jpe?g|webp|gif|svg|avif)$/i.test(name) &&
      !files.some((f) => f.src === src && f.name === name)
    )
      files.push({ name, src });
  }
  return files;
}

function geminiUrls() {
  let urls = new Map<string, string>();
  const receive = (event: Event) => {
    try {
      urls = new Map(JSON.parse((event as CustomEvent).detail));
    } catch {
      /* No history available. */
    }
  };
  window.addEventListener(replyFiles, receive);
  window.dispatchEvent(new CustomEvent(readFiles));
  window.removeEventListener(replyFiles, receive);
  return urls;
}

interface ChatMessage {
  author?: { role: string };
  metadata?: { attachments?: { id: string; name: string; mime_type?: string }[] };
  content?: { parts?: unknown[] };
}

// Resolve links only when a ZIP is requested. Credentials never leave chatgpt.com.
export async function prepareFiles(
  assistant: Assistant,
  messages: ExportMessage[],
  fetcher: typeof fetch,
) {
  if (assistant === 'Gemini') {
    const urls = geminiUrls();
    for (const msg of messages) {
      if (msg.role !== 'user') continue;
      const id = responseId(msg.id.slice(2));
      for (const file of msg.files ?? [])
        if (!file.src && id) file.src = urls.get(id + ':' + file.name);
    }
    return true;
  }
  const cid = /\/c\/([\w-]+)\/?$/.exec(location.pathname)?.[1];
  if (assistant !== 'ChatGPT' || location.origin !== 'https://chatgpt.com' || !cid) return true;
  try {
    const get = async (path: string, token?: string) => {
      const res = await fetcher('https://chatgpt.com/' + path, {
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
      if (!res.ok) throw new Error('File lookup failed');
      return res.json();
    };
    const { accessToken } = await get('api/auth/session');
    if (!accessToken) return false;
    const base = 'backend-api/conversation/' + cid;
    const { mapping } = await get(base, accessToken);
    if (!mapping) return false;
    const resolve = async (path: string) => {
      try {
        const url = (await get(path, accessToken)).download_url;
        return typeof url === 'string' && url ? new URL(url, location.origin).href : undefined;
      } catch {
        return undefined;
      }
    };

    for (const msg of messages) {
      const seen = new Set<string>();
      for (const id of msg.messageIds ?? [msg.id]) {
        const native: ChatMessage | undefined = mapping[id]?.message;
        if (native?.author?.role !== msg.role) continue;
        const files = (msg.files ??= []);
        if (msg.role === 'user') {
          for (const a of native.metadata?.attachments ?? []) {
            if (!a.name || !/^file[-_][\w-]+$/.test(a.id) || a.mime_type?.startsWith('image/'))
              continue;
            if (seen.has(a.id)) continue;
            seen.add(a.id);
            const file = files.find((f) => !f.src && f.name === a.name) ?? { name: a.name };
            if (!files.includes(file)) files.push(file);
            file.src = await resolve('backend-api/files/' + a.id + '/download');
          }
        } else {
          for (const text of native.content?.parts ?? []) {
            if (typeof text !== 'string') continue;
            for (const [, path] of text.matchAll(/\]\((sandbox:\/mnt\/data\/[^)\s"'`<>]+)\)/g)) {
              if (seen.has(path) || /\.(png|jpe?g|webp|svg|gif|avif)$/i.test(path)) continue;
              seen.add(path);
              let name = path.split('/').pop()!;
              try {
                name = decodeURIComponent(name);
              } catch {
                /* Keep the original name. */
              }
              const file = files.find((f) => f.src === path || f.name === name) ?? { name };
              if (!files.includes(file)) files.push(file);
              if (file.src?.startsWith('https:')) continue;
              const query = new URLSearchParams({ message_id: id, sandbox_path: path.slice(8) });
              file.src = await resolve(base + '/interpreter/download?' + query);
            }
          }
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function downloadFile(src: string, assistant: Assistant, fetcher: typeof fetch) {
  try {
    const url = new URL(src);
    const origin = assistant === 'Gemini' ? 'https://gemini.google.com' : 'https://chatgpt.com';
    const trusted =
      assistant === 'Gemini'
        ? (url.origin === 'https://contribution.usercontent.google.com' &&
            url.pathname === '/download') ||
          url.origin === 'https://googleusercontent.com'
        : url.origin === 'https://files.oaiusercontent.com' ||
          (url.origin === origin &&
            (url.pathname.startsWith('/backend-api/files/') ||
              url.pathname === '/backend-api/estuary/content'));
    if (!trusted && !(url.protocol === 'blob:' && url.origin === origin)) return null;
    const res = await fetcher(src, {
      credentials:
        url.origin === 'https://contribution.usercontent.google.com' || url.origin === origin
          ? 'include'
          : 'omit',
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok || /text\/html|application\/xhtml/i.test(res.headers.get('content-type') || ''))
      return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (
      !bytes.length ||
      /^\s*<(?:!doctype html|html)\b/i.test(new TextDecoder().decode(bytes.subarray(0, 256)))
    )
      return null;
    return bytes;
  } catch {
    return null;
  }
}
