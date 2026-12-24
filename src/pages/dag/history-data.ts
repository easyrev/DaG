// Zero-split cursor scanner for Gemini batchexecute `hNvQHb` turn timestamps.

export const historyRead = 'dag-read-turn-times';
export const historyReply = 'dag-turn-times';
export const maxHistoryRows = 4096;
export const historyRPC = 'hNvQHb';

const HEX_ID_RE = /^[0-9a-f]{8,64}$/i;
const ROUTE_SLOT_RE = /^\/u\/(\d+)(?:\/|$)/;
const CHAT_PATH_RE = /^\/(?:u\/\d+\/)?(?:app|gem\/[^/]+)\/(?:c_)?([0-9a-f]{8,64})\/?$/i;

const MIN_VALID_EPOCH_MS = 1_420_000_000_000;
const MAX_VALID_EPOCH_MS = 4_000_000_000_000;
const NANOS_PER_SECOND = 1_000_000_000;

export function accountSlot(pathname: string): string {
  return ROUTE_SLOT_RE.exec(pathname)?.[1] ?? '0';
}

export function historyPage(pathname: string): string | null {
  const chatHex = CHAT_PATH_RE.exec(pathname)?.[1];
  return chatHex ? `${accountSlot(pathname)}:${chatHex.toLowerCase()}` : null;
}

export function responseId(rawId: string): string | null {
  const stripped = rawId.startsWith('r_') || rawId.startsWith('R_') ? rawId.slice(2) : rawId;
  return HEX_ID_RE.test(stripped) ? stripped.toLowerCase() : null;
}

export function validTurnTime(epochMs: unknown): epochMs is number {
  return (
    typeof epochMs === 'number' &&
    Number.isSafeInteger(epochMs) &&
    epochMs >= MIN_VALID_EPOCH_MS &&
    epochMs < MAX_VALID_EPOCH_MS
  );
}

function extractTurnEpochMs(turnTuple: unknown[]): number | null {
  for (let idx = turnTuple.length - 1; idx >= 1; idx--) {
    const candidate = turnTuple[idx];
    if (!Array.isArray(candidate) || candidate.length < 2) continue;
    const [sec, nanos] = candidate;
    if (
      typeof sec !== 'number' ||
      typeof nanos !== 'number' ||
      !Number.isInteger(sec) ||
      !Number.isInteger(nanos) ||
      nanos < 0 ||
      nanos >= NANOS_PER_SECOND
    ) {
      continue;
    }
    const epochMs = sec * 1000 + Math.round(nanos / 1_000_000);
    if (validTurnTime(epochMs)) return epochMs;
  }
  return null;
}

export const readFiles = 'dag-read-turn-files';
export const replyFiles = 'dag-turn-files';
type FileReader = (cid: string, id: string, name: string, url: string) => void;

function decodeHistoryPayload(
  serializedPayload: string,
  emit: (conversationId: string, turnResponseId: string, epochMs: number) => void,
  onFile?: FileReader,
) {
  if (!serializedPayload.includes('c_')) return;
  let root: unknown;
  try {
    root = JSON.parse(serializedPayload);
  } catch {
    return;
  }
  if (!Array.isArray(root)) return;

  for (const section of root) {
    if (!Array.isArray(section)) continue;
    for (const entry of section) {
      if (!Array.isArray(entry) || !Array.isArray(entry[0])) continue;
      const [rawChatId, rawRespId] = entry[0] as unknown[];
      if (
        typeof rawChatId !== 'string' ||
        !rawChatId.startsWith('c_') ||
        !HEX_ID_RE.test(rawChatId.slice(2)) ||
        typeof rawRespId !== 'string'
      ) {
        continue;
      }
      const normalizedRespId = responseId(rawRespId);
      if (!normalizedRespId) continue;
      if (onFile) {
        const uploads = entry[2]?.[0]?.[4]?.[0];
        // Some responses include earlier uploads as context. The exporter
        // also requires a matching visible file card in this exact turn.
        for (const group of [uploads?.[3], uploads?.[4]]) {
          if (!Array.isArray(group)) continue;
          for (const file of group) {
            const name = file?.[2],
              url = file?.[7]?.[1];
            if (
              typeof name === 'string' &&
              typeof url === 'string' &&
              url.startsWith('https://contribution.usercontent.google.com/download?')
            )
              onFile(rawChatId.slice(2).toLowerCase(), normalizedRespId, name, url);
          }
        }
      }
      const epochMs = extractTurnEpochMs(entry);
      if (epochMs !== null) {
        emit(rawChatId.slice(2).toLowerCase(), normalizedRespId, epochMs);
      }
    }
  }
}

function decodeEnvelopeLine(
  jsonLine: string,
  emit: (conversationId: string, turnResponseId: string, epochMs: number) => void,
  onFile?: FileReader,
) {
  let envelope: unknown;
  try {
    envelope = JSON.parse(jsonLine);
  } catch {
    return;
  }
  if (!Array.isArray(envelope)) return;

  for (const item of envelope) {
    if (
      Array.isArray(item) &&
      item[0] === 'wrb.fr' &&
      item[1] === historyRPC &&
      typeof item[2] === 'string'
    ) {
      decodeHistoryPayload(item[2], emit, onFile);
    }
  }
}

/**
 * Scans a raw `batchexecute` stream using `indexOf` cursor jumps so non-matching
 * multi-megabyte RPC lines are never split or allocated as intermediate strings.
 */
export function readHistoryTimes(
  streamBody: string,
  onTurnTime: (conversationId: string, turnResponseId: string, epochMs: number) => void,
  onFile?: FileReader,
) {
  let hit = streamBody.indexOf(historyRPC);
  while (hit !== -1) {
    const lineStart = streamBody.lastIndexOf('\n', hit) + 1;
    const nextBreak = streamBody.indexOf('\n', hit);
    const lineEnd = nextBreak === -1 ? streamBody.length : nextBreak;

    let trimEnd = lineEnd;
    if (trimEnd > lineStart && streamBody.charCodeAt(trimEnd - 1) === 13) {
      trimEnd--;
    }
    if (
      trimEnd - lineStart > 2 &&
      streamBody.charCodeAt(lineStart) === 91 &&
      streamBody.charCodeAt(lineStart + 1) === 91
    ) {
      decodeEnvelopeLine(streamBody.slice(lineStart, trimEnd), onTurnTime, onFile);
    }

    hit = nextBreak === -1 ? -1 : streamBody.indexOf(historyRPC, lineEnd + 1);
  }
}
