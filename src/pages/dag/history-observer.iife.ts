// Standalone MAIN-world entry. Only ids and epoch milliseconds cross into the UI.
import {
  accountSlot,
  historyPage,
  historyRead,
  historyReply,
  historyRPC,
  maxHistoryRows,
  readHistoryTimes,
} from './history-data';
const cache = new Map<string, Map<string, number>>();
const maxBody = 16 * 1024 * 1024;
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
  readHistoryTimes(body, (cid, id, time) => {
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
  });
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
  const slot = slotOf(raw);
  // Preserve the promise Gemini handed to its own rendering code.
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
const observeOpen: typeof open = function (
  this: XMLHttpRequest,
  method: string,
  url: string | URL,
  ...rest: unknown[]
) {
  Reflect.apply(open, this, [method, url, ...rest]);
  this.removeEventListener('loadend', finished);
  const slot = slotOf(String(url));
  if (slot === null) requests.delete(this);
  else {
    requests.set(this, slot);
    this.addEventListener('loadend', finished, { once: true });
  }
};

// A declarative injection and a repair can both reach the same document.
const installed = Symbol.for('DaG.historyObserver');
if (!Reflect.has(window, installed)) {
  window.addEventListener(historyRead, publish);
  window.fetch = observeFetch;
  XMLHttpRequest.prototype.open = observeOpen;
  Reflect.set(window, installed, true);
}
