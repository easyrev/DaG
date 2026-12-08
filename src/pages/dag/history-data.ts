// Decodes turn creation timestamps from Gemini's batchexecute hNvQHb wire frames.
export const historyRead = 'dag-read-turn-times';
export const historyReply = 'dag-turn-times';
export const maxHistoryRows = 4096;
export const historyRPC = 'hNvQHb';
const hex = /^[0-9a-f]{8,64}$/i;

export function accountSlot(path: string) {
  return /^\/u\/(\d+)(?:\/|$)/.exec(path)?.[1] ?? '0';
}
export function historyPage(path: string) {
  const id = /^\/(?:u\/\d+\/)?(?:app|gem\/[^/]+)\/(?:c_)?([0-9a-f]{8,64})\/?$/i.exec(path)?.[1];
  return id ? accountSlot(path) + ':' + id.toLowerCase() : null;
}
export function responseId(value: string) {
  const id = value.replace(/^r_/i, '');
  return hex.test(id) ? id.toLowerCase() : null;
}
export function validTurnTime(time: unknown): time is number {
  return (
    typeof time === 'number' &&
    Number.isSafeInteger(time) &&
    time >= 1420000000000 &&
    time < 4000000000000
  );
}
export function readHistoryTimes(
  body: string,
  put: (cid: string, id: string, time: number) => void,
) {
  // Each length-prefixed frame is a single JSON line. Embedded line breaks are escaped.
  for (const line of body.split('\n')) {
    if (!line.startsWith('[[') || !line.includes(historyRPC)) continue;
    try {
      const frame: unknown = JSON.parse(line);
      if (!Array.isArray(frame)) continue;
      for (const row of frame) {
        if (
          !Array.isArray(row) ||
          row[0] !== 'wrb.fr' ||
          row[1] !== historyRPC ||
          typeof row[2] !== 'string'
        )
          continue;
        readPayload(row[2], put);
      }
    } catch {
      // Non-data and incomplete frames can occur alongside valid frames.
    }
  }
}
function readPayload(raw: string, put: (cid: string, id: string, time: number) => void) {
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return;
  }
  if (!Array.isArray(payload)) return;
  for (const group of payload) {
    if (!Array.isArray(group)) continue;
    for (const turn of group) {
      if (!Array.isArray(turn) || !Array.isArray(turn[0])) continue;
      const [cid, rid] = turn[0];
      if (
        typeof cid !== 'string' ||
        !cid.startsWith('c_') ||
        !hex.test(cid.slice(2)) ||
        typeof rid !== 'string'
      )
        continue;
      const id = responseId(rid);
      if (!id) continue;
      for (let i = turn.length - 1; i >= 1; i--) {
        const pair = turn[i];
        if (!Array.isArray(pair)) continue;
        const [sec, nanos] = pair;
        if (!Number.isInteger(sec) || !Number.isInteger(nanos) || nanos < 0 || nanos >= 1e9)
          continue;
        const time = sec * 1000 + Math.round(nanos / 1e6);
        if (!validTurnTime(time)) continue;
        put(cid.slice(2).toLowerCase(), id, time);
        break;
      }
    }
  }
}
