import { uiText } from './locale';
import { button, node, surface } from './ui';
import { request } from './runtime';
import type { Scope } from './account';
import { chatPage } from './gemini';

interface Metric {
  percent: string;
  detail: string;
}

export interface Usage {
  daily: Metric | null;
  weekly: Metric | null;
  at: number;
}

function displayPercent(percent: string) {
  return percent
    .replace(/^已用 /, uiText('Used: ', '已用 '))
    .replace(/^剩余 /, uiText('Remaining: ', '剩余 '));
}

function parseMeter(percent: string): { width: number; level: 'normal' | 'warn' | 'high' } | null {
  const match = percent.match(/(\d+(?:[.,]\d+)?)/);
  if (!match) return null;
  const raw = Math.max(0, Math.min(100, Number(match[1].replace(',', '.'))));
  if (!Number.isFinite(raw)) return null;
  const isRemaining = /^剩余/.test(percent);
  const used = isRemaining ? 100 - raw : raw;
  const level = used >= 90 ? 'high' : used >= 75 ? 'warn' : 'normal';
  return { width: raw, level };
}

export function usageRoot(doc: Document = document) {
  const block = doc.querySelector('[data-testid="current-usage"],[data-testid="weekly-usage"]');
  if (block) {
    return block.closest('section') ?? block.closest('ul') ?? block.parentElement;
  }
  return doc.querySelector('usage-metrics-window,.usage-metrics-container');
}

export function readUsage(root: Element) {
  function read(selector: string): Metric | null {
    const block = root.querySelector(selector);
    if (!block) return null;
    const metric = [...block.querySelectorAll('strong,span,p')].find(
      (e) => !e.children.length && /[%％]/.test(e.textContent ?? ''),
    );
    const text = (metric?.textContent ?? block.textContent ?? '').trim();
    const number = text.match(/\d+(?:[.,]\d+)?\s*[%％]/)?.[0];
    if (!number) return null;
    const percent = /(?:used|已用|已使用)/i.test(text)
      ? '已用 ' + number
      : /(?:remaining|left|剩余|剩餘)/i.test(text)
        ? '剩余 ' + number
        : number;
    const detail =
      block.querySelector('[class*="reset-time"]')?.textContent ??
      [...block.querySelectorAll('span,p,div')].find(
        (el) => !el.children.length && /resets?|重置|重設/i.test(el.textContent ?? ''),
      )?.textContent ??
      '';
    return { percent, detail: detail.trim() };
  }
  const daily = read('[data-testid="current-usage"],.gxu-currently');
  const weekly = read('[data-testid="weekly-usage"],.gxu-weekly');
  return daily || weekly ? { daily, weekly } : null;
}

export function usagePanel(getScope: () => Scope, signal: AbortSignal) {
  const s = surface('quota');
  let key = '';
  let snapshot: Usage | undefined;
  let open = false;
  let signature = '';
  let lastRoot: Element | null = null;
  let owner = '';
  let enabled = true;
  let load = 0;
  let refreshing = '';
  let refreshError = '';

  async function refresh() {
    const account = getScope().personal;
    const target = account && account + ':usage';
    if (!target || key !== target || refreshing === target) return;
    refreshing = target;
    refreshError = '';
    render();
    try {
      const fresh = await request<Usage>('refresh-usage', { account });
      if (key === target && fresh?.at >= (snapshot?.at ?? 0)) {
        load++;
        snapshot = fresh;
      }
    } catch (error) {
      if (key === target)
        refreshError =
          error instanceof Error ? error.message : uiText('Could not read usage', '读取用量失败');
    } finally {
      if (refreshing === target) refreshing = '';
      if (key === target && !signal.aborted) render();
    }
  }

  function visit() {
    const link = document.createElement('a');
    link.href = location.origin + getScope().route + '/usage';
    link.target = '_blank';
    link.rel = 'noopener';
    link.click();
  }

  function render() {
    const box = node('div', 'quota');
    if (open) {
      const pop = node('div', 'quota-pop');
      const head = node('div', 'quota-head');
      head.append(
        node('strong', '', uiText('Gemini usage limits', 'Gemini 使用限额')),
        button(
          uiText('Collapse', '收起'),
          () => {
            open = false;
            render();
          },
          { icon: 'close', small: true },
        ),
      );
      pop.append(head);

      if (snapshot) {
        const metrics = node('div', 'quota-metrics');
        for (const [label, metric] of [
          [uiText('Current', '当前'), snapshot.daily],
          [uiText('This week', '本周'), snapshot.weekly],
        ] as const) {
          if (!metric) continue;
          const item = node('div', 'quota-metric');
          const row = node('div', 'quota-row');
          row.append(
            node('span', 'quota-label', label),
            node('span', 'quota-val', displayPercent(metric.percent)),
          );
          item.append(row);
          const meter = parseMeter(metric.percent);
          if (meter) {
            const track = node('div', 'meter-track');
            const fill = node('div', 'meter-fill');
            fill.style.width = `${meter.width}%`;
            if (meter.level !== 'normal') fill.dataset.level = meter.level;
            track.append(fill);
            item.append(track);
          }
          if (metric.detail) item.append(node('span', 'quota-detail', metric.detail));
          metrics.append(item);
        }
        pop.append(metrics);
        pop.append(
          node(
            'p',
            'minor',
            uiText('Last checked: ', '读取于 ') + new Date(snapshot.at).toLocaleString(),
          ),
        );
      } else {
        pop.append(
          node(
            'p',
            'minor',
            uiText(
              'Refresh to see the official usage limits for this account.',
              '点击下方刷新，读取当前帐号的官方使用限额。',
            ),
          ),
        );
      }

      if (refreshError) pop.append(node('p', 'quota-error', refreshError));

      const reading = refreshing === key && !!key;
      const refreshButton = button(
        reading ? uiText('Checking…', '读取中…') : uiText('Refresh usage', '刷新用量'),
        refresh,
        {
          icon: 'refresh',
          cls: 'primary',
        },
      );
      refreshButton.disabled = reading;
      const officialButton = button(uiText('Official page', '官方页面'), visit, {
        icon: 'external',
        cls: 'secondary',
      });
      officialButton.setAttribute('aria-label', uiText('View official usage', '查看官方用量'));
      officialButton.title = uiText('View official usage', '查看官方用量');

      const actions = node('div', 'quota-actions');
      actions.append(refreshButton, officialButton);
      pop.append(actions);
      box.append(pop);
    }

    const b = button(
      snapshot
        ? [
            snapshot.daily && uiText('Current: ', '当前 ') + displayPercent(snapshot.daily.percent),
            snapshot.weekly && uiText('Weekly: ', '周 ') + displayPercent(snapshot.weekly.percent),
          ]
            .filter(Boolean)
            .join(' · ')
        : uiText('Usage', '用量'),
      () => {
        open = !open;
        render();
      },
      { icon: 'chart', cls: 'pill' },
    );
    b.setAttribute('aria-expanded', String(open));
    box.append(b);
    s.root.replaceChildren(box);
  }

  document.addEventListener(
    'pointerdown',
    (e) => {
      if (open && !e.composedPath().includes(s.el)) {
        open = false;
        render();
      }
    },
    { signal },
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (open && e.key === 'Escape') {
        open = false;
        render();
      }
    },
    { signal },
  );

  const change = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && key && c[key]) {
      load++;
      snapshot = c[key].newValue;
      render();
    }
  };
  chrome.storage.onChanged.addListener(change);
  signal.addEventListener('abort', () => {
    if (chrome.runtime?.id) chrome.storage.onChanged.removeListener(change);
    s.el.remove();
  });

  function readOfficial(account: string | null) {
    if (!/^\/(?:u\/\d+\/)?usage\/?$/.test(location.pathname)) {
      lastRoot = null;
      signature = '';
      return null;
    }
    if (!account) return null;
    const root = usageRoot();
    if (!root) return null;
    const target = account + ':usage';
    if (root !== lastRoot) {
      lastRoot = root;
      owner = target;
      signature = '';
    }
    if (owner !== target) {
      owner = '';
      return null;
    }
    return readUsage(root);
  }

  return {
    render,
    sync(show: boolean) {
      enabled = show;
      const scope = getScope();
      const next = scope.personal ? scope.personal + ':usage' : '';
      if (next !== key) {
        key = next;
        refreshError = '';
        snapshot = undefined;
        open = false;
        signature = '';
        const n = ++load;
        render();
        if (key)
          void chrome.storage.local.get(key).then((v) => {
            if (load === n && key === next && !signal.aborted) {
              snapshot = v[key];
              render();
            }
          });
      }
      const value = readOfficial(scope.personal);
      if (value && signature !== JSON.stringify(value)) {
        signature = JSON.stringify(value);
        snapshot = { ...value, at: Date.now() };
        void chrome.storage.local.set({ [key]: snapshot });
      }
      if (!enabled || !chatPage() || !key) {
        s.el.remove();
        return;
      }
      if (!s.el.isConnected) {
        document.body.append(s.el);
        render();
      }
    },
    readOfficial,
    visit,
  };
}
