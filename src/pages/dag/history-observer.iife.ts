// Standalone MAIN-world entry. File URLs stay in memory and are requested only for ZIP export.
import {
  accountSlot,
  readFiles,
  replyFiles,
  historyPage,
  historyRead,
  historyReply,
  historyRPC,
  maxHistoryRows,
  readHistoryTimes,
} from './history-data';

const streamSendEvent = 'dag-stream-send';
const cache = new Map<string, Map<string, number>>();
const files = new Map<string, Map<string, string>>();
function publishFiles() {
  const page = historyPage(location.pathname);
  if (page)
    window.dispatchEvent(
      new CustomEvent(replyFiles, { detail: JSON.stringify([...(files.get(page) ?? [])]) }),
    );
}
const maxBody = 16 * 1024 * 1024;

function isStreamGenerateUrl(raw: string): boolean {
  if (!raw.includes('StreamGenerate')) return false;
  try {
    const url = new URL(raw, location.origin);
    return url.origin === location.origin && url.pathname.includes('StreamGenerate');
  } catch {
    return false;
  }
}

function notifyStreamSend() {
  window.dispatchEvent(new CustomEvent(streamSendEvent));
}

function slotOf(raw: string) {
  if (!raw.includes(historyRPC) || !raw.includes('batchexecute')) return null;
  try {
    const url = new URL(raw, location.origin);
    if (
      url.origin !== location.origin ||
      !url.pathname.endsWith('/batchexecute') ||
      !url.searchParams.get('rpcids')?.split(',').includes(historyRPC)
    )
      return null;
    const auth = url.searchParams.get('authuser');
    if (auth && /^\d+$/.test(auth)) return auth;
    const routed = /\/u\/(\d+)(?:\/|$)/.exec(url.pathname);
    return routed?.[1] ?? accountSlot(url.searchParams.get('source-path') || location.pathname);
  } catch {
    return null;
  }
}

function publish() {
  const page = historyPage(location.pathname);
  const times = page && cache.get(page);
  if (times)
    window.dispatchEvent(
      new CustomEvent(historyReply, { detail: JSON.stringify({ page, rows: [...times] }) }),
    );
}

function capture(slot: string, body: string) {
  if (!body || body.length > maxBody) return;
  const current = historyPage(location.pathname);
  let changed = false;
  readHistoryTimes(
    body,
    (cid, id, time) => {
      const key = slot + ':' + cid;
      let rows = cache.get(key);
      if (!rows) {
        if (cache.size >= 6) cache.delete(cache.keys().next().value!);
        rows = new Map();
        cache.set(key, rows);
      }
      if (rows.get(id) === time) return;
      if (rows.size >= maxHistoryRows && !rows.has(id)) rows.delete(rows.keys().next().value!);
      rows.set(id, time);
      if (current === key) changed = true;
    },
    (cid, id, name, url) => {
      const key = slot + ':' + cid;
      if (!files.has(key)) {
        if (files.size >= 6) files.delete(files.keys().next().value!);
        files.set(key, new Map());
      }
      const page = files.get(key)!;
      if (page.size < maxHistoryRows) page.set(id + ':' + name, url);
    },
  );
  if (changed) publish();
}

const nativeFetch = window.fetch;
const observeFetch: typeof window.fetch = function (this: unknown, input) {
  const promise: Promise<Response> = Reflect.apply(nativeFetch, this, arguments);
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input instanceof Request
          ? input.url
          : '';
  if (isStreamGenerateUrl(raw)) notifyStreamSend();
  const slot = slotOf(raw);
  if (slot !== null)
    void promise
      .then(async (response) => {
        if (response.ok && Number(response.headers.get('content-length')) <= maxBody)
          capture(slot, await response.clone().text());
      })
      .catch(() => {});
  return promise;
};

const open = XMLHttpRequest.prototype.open;
const requests = new WeakMap<XMLHttpRequest, string>();
const streamRequests = new WeakSet<XMLHttpRequest>();

function finished(this: XMLHttpRequest) {
  const slot = requests.get(this);
  requests.delete(this);
  if (
    slot !== undefined &&
    this.status === 200 &&
    (!this.responseType || this.responseType === 'text')
  )
    capture(slot, this.responseText);
}

const send = XMLHttpRequest.prototype.send;
const observeSend: typeof send = function (
  this: XMLHttpRequest,
  ...args: [Document | XMLHttpRequestBodyInit | null | undefined]
) {
  if (streamRequests.has(this)) {
    streamRequests.delete(this);
    notifyStreamSend();
  }
  return Reflect.apply(send, this, args);
};

const observeOpen: typeof open = function (
  this: XMLHttpRequest,
  method: string,
  url: string | URL,
  ...rest: unknown[]
) {
  Reflect.apply(open, this, [method, url, ...rest]);
  this.removeEventListener('loadend', finished);
  const raw = String(url);
  if (isStreamGenerateUrl(raw)) streamRequests.add(this);
  else streamRequests.delete(this);
  const slot = slotOf(raw);
  if (slot === null) requests.delete(this);
  else {
    requests.set(this, slot);
    this.addEventListener('loadend', finished, { once: true });
  }
};

const installed = Symbol.for('DaG.historyObserver');
if (!Reflect.has(window, installed)) {
  window.addEventListener(historyRead, publish);
  window.addEventListener(readFiles, publishFiles);
  window.fetch = observeFetch;
  XMLHttpRequest.prototype.open = observeOpen;
  XMLHttpRequest.prototype.send = observeSend;
  Reflect.set(window, installed, true);
}
