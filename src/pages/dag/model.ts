import { uiText } from './locale';
import { editor, modelSelector, newChat, newSelector, textOf, waitFor } from './gemini';
import { notice } from './ui';

export type ThinkingLevel = 'low' | 'medium' | 'high';

export interface Model {
  id: string;
  label: string;
  thinkingLevel?: ThinkingLevel;
  thinkingLabel?: string;
  triggerPrimary?: string;
  triggerBadge?: string;
}

const THINKING_LEVELS: readonly ThinkingLevel[] = ['low', 'medium', 'high'];
const SILENT_MENU_ATTR = 'data-dag-silent-model';
const CLOAKED_BTN_ATTR = 'data-dag-cloaked-model-btn';
const MAX_BTN_CLOAK_MS = 180;
const SILENT_WATCHDOG_MS = 3200;

const itemSel =
  '[data-mode-id],[role="menuitemradio"][data-test-id^="bard-mode-option-"],[role="menuitemradio"][data-testid^="bard-mode-option-"],[data-test-id^="bard-mode-option-"],[data-testid^="bard-mode-option-"]';
const menuContainerSel =
  '[data-test-id="gem-mode-menu"],[data-testid="gem-mode-menu"],[role="menu"],[role="listbox"]';
const menuOptionSel =
  '[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"],[role="radio"],[role="option"],mat-button-toggle,gem-menu-item,[data-thinking-level],[data-test-id*="thinking-level"],[data-testid*="thinking-level"]';
const submenuTriggerSel = '[aria-haspopup="menu"],[aria-haspopup="true"]';
const badgeSel =
  '.picker-secondary-text,[data-test-id="thinking-level-badge"],[data-testid="thinking-level-badge"],.thinking-level-badge';
const decorationSel =
  'mat-icon,gem-icon,google-symbols,svg,style,script,[data-mat-icon-name],[fonticon],.material-icons,.google-material-icons,.cdk-visually-hidden,.sr-only,[hidden]';
const secondaryTextSel =
  '.sublabel,.description,.mode-subtitle,.mdc-list-item__secondary-text,.gds-body-s,.gds-label-s';

function defaultTierLabel(level: ThinkingLevel): string {
  if (level === 'low') return uiText('Low', '低');
  if (level === 'medium') return uiText('Medium', '中');
  return uiText('High', '高');
}

export function formatModelSummary(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<Model>;
  const label = typeof candidate.label === 'string' ? candidate.label.trim() : '';
  if (!label) return null;
  const explicitTier =
    typeof candidate.thinkingLabel === 'string' ? candidate.thinkingLabel.trim() : '';
  const level =
    candidate.thinkingLevel && THINKING_LEVELS.includes(candidate.thinkingLevel)
      ? candidate.thinkingLevel
      : undefined;
  const tierText = explicitTier || (level ? defaultTierLabel(level) : '');
  return tierText ? `${label} · ${tierText}` : label;
}

function normalizeSpace(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/\u200b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanTextExcluding(root: Element, excludeSelector: string): string {
  let out = '';
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const excluded = node.parentElement?.closest(excludeSelector);
      return excluded && root.contains(excluded)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT;
    },
  });
  while (walker.nextNode()) out += (walker.currentNode.nodeValue ?? '') + ' ';
  return normalizeSpace(out);
}

function isRendered(el: Element | null | undefined): el is HTMLElement {
  return el instanceof HTMLElement && el.isConnected && el.getBoundingClientRect().width > 0;
}

function isControlDisabled(el: Element | null | undefined): boolean {
  if (!el) return true;
  if ('disabled' in el && Boolean((el as HTMLButtonElement).disabled)) return true;
  return (
    el.getAttribute('aria-disabled') === 'true' ||
    el.getAttribute('aria-busy') === 'true' ||
    el.hasAttribute('disabled')
  );
}

function isLiveControlReady(el: HTMLElement | null | undefined): el is HTMLElement {
  return isRendered(el) && !isControlDisabled(el);
}

function hasLockIcon(item: HTMLElement): boolean {
  for (const ic of item.querySelectorAll<HTMLElement>(
    'mat-icon,gem-icon,[data-mat-icon-name],[fonticon]',
  )) {
    if (ic.hasAttribute('hidden')) continue;
    if (item.isConnected && ic.getBoundingClientRect().width <= 0) continue;
    const names = [
      ic.getAttribute('data-mat-icon-name'),
      ic.getAttribute('fonticon'),
      ic.getAttribute('name'),
      normalizeSpace(ic.textContent),
    ];
    if (names.some((n) => n === 'lock' || n === 'lock_outline')) return true;
  }
  return false;
}

const options = (scope: ParentNode = document) =>
  [...scope.querySelectorAll<HTMLElement>(itemSel)].filter(isRendered);

export function modelOf(item: HTMLElement): Model | null {
  const rawTestId = item.dataset.testId ?? item.getAttribute('data-testid') ?? '';
  const id = item.dataset.modeId || rawTestId.replace(/^bard-mode-option-/, '');
  if (
    !id ||
    /upsell|upgrade/i.test(id) ||
    isControlDisabled(item) ||
    item.querySelector('[aria-disabled="true"],[disabled]') ||
    hasLockIcon(item)
  ) {
    return null;
  }

  const primaryEl = item.querySelector(
    '.mode-title,.label,.gds-title-m,.mdc-list-item__primary-text',
  );
  const secondaryEl = item.querySelector(
    '.sublabel,.mode-subtitle,.gds-body-m,.mdc-list-item__secondary-text',
  );
  const primary = primaryEl ? cleanTextExcluding(primaryEl, decorationSel) : '';
  const secondary = secondaryEl ? cleanTextExcluding(secondaryEl, decorationSel) : '';
  // Gemini 4 menus place the task description ("Everyday help" / "高难任务") in primary and
  // the versioned model name ("4 Hydrogen" / "4 Carbon" / "3.1 Pro") in secondary.
  const versioned = (text: string) => /^\d+(?:\.\d+)*\s+\S/.test(text);
  const chosen =
    versioned(secondary) && !versioned(primary)
      ? secondary
      : primary || normalizeSpace(item.getAttribute('aria-label')) || id;
  return { id, label: chosen };
}

function isItemSelected(item: HTMLElement): boolean {
  for (const attr of ['aria-checked', 'aria-selected', 'aria-pressed']) {
    const val = item.getAttribute(attr);
    if (val === 'true') return true;
    if (val === 'false') return false;
  }
  const input = item.matches('input[type="radio"],input[type="checkbox"]')
    ? (item as HTMLInputElement)
    : item.querySelector<HTMLInputElement>('input[type="radio"],input[type="checkbox"]');
  if (input) return input.checked;
  return (
    item.matches('.selected,.mat-button-toggle-checked,.mdc-list-item--selected') ||
    Boolean(
      item.querySelector(
        '.selected,.mat-button-toggle-checked,mat-icon[data-mat-icon-name="check"],mat-icon[fonticon="check"],gem-icon[name="check"]',
      ),
    )
  );
}

const selected = (items: HTMLElement[]) => items.find(isItemSelected);

function readTriggerSnapshot(t: HTMLElement): { primary: string; badge: string; full: string } {
  const badgeEl = t.querySelector(badgeSel);
  const badge = badgeEl ? cleanTextExcluding(badgeEl, decorationSel) : '';
  const primary = cleanTextExcluding(t, `${decorationSel},${badgeSel}`);
  const full = cleanTextExcluding(t, decorationSel);
  return { primary, badge, full };
}

function canSkipViaTrigger(t: HTMLElement, m: Model): boolean {
  const snap = readTriggerSnapshot(t);
  const modeMatches =
    (Boolean(t.dataset.modeId) && t.dataset.modeId === m.id) ||
    (Boolean(m.triggerPrimary) &&
      (m.thinkingLevel ? snap.primary === m.triggerPrimary : snap.full === m.triggerPrimary));
  if (!modeMatches) return false;
  if (!m.thinkingLevel) return true;
  // Fast-path only when the closed trigger button displays a non-empty tier badge matching the
  // saved tier; an unlabeled trigger cannot distinguish explicit "low" from a default-"medium" model.
  return Boolean(m.triggerBadge) && snap.badge === m.triggerBadge;
}

function isModelCandidate(el: HTMLElement): boolean {
  if (el.matches(itemSel) || Boolean(el.querySelector(itemSel))) return true;
  const rawTestId = el.dataset.testId ?? el.getAttribute('data-testid') ?? '';
  return Boolean(el.dataset.modeId || rawTestId.startsWith('bard-mode-option-'));
}

function getSubmenuTrigger(item: HTMLElement): HTMLElement | null {
  if (item.matches(submenuTriggerSel)) return item;
  return item.querySelector<HTMLElement>(submenuTriggerSel);
}

function findControlledVisible(controller: HTMLElement): HTMLElement | null {
  const ids =
    `${controller.getAttribute('aria-controls') ?? ''} ${controller.getAttribute('aria-owns') ?? ''}`
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  for (const id of ids) {
    const target = document.getElementById(id);
    if (isRendered(target)) return target;
  }
  return null;
}

function findOpenModeMenu(t: HTMLElement): HTMLElement | null {
  const controlled = findControlledVisible(t);
  if (controlled) return controlled;

  const visibleMenus = [...document.querySelectorAll<HTMLElement>(menuContainerSel)].filter(
    (m) => isRendered(m) && !m.closest('[data-dag-ui]'),
  );
  const exact = visibleMenus.filter(
    (m) =>
      m.getAttribute('data-test-id') === 'gem-mode-menu' ||
      m.getAttribute('data-testid') === 'gem-mode-menu',
  );
  if (exact.length === 1) return exact[0]!;

  const withModels = visibleMenus.filter((m) => options(m).length > 0);
  if (withModels.length === 1) return withModels[0]!;
  if (
    visibleMenus.length === 1 &&
    (t.getAttribute('aria-expanded') === 'true' ||
      Boolean(document.querySelector('.cdk-overlay-backdrop.cdk-overlay-backdrop-showing')))
  ) {
    return visibleMenus[0]!;
  }
  return null;
}

function isMenuOpen(t: HTMLElement): boolean {
  return Boolean(
    findOpenModeMenu(t) || options().length > 0 || t.getAttribute('aria-expanded') === 'true',
  );
}

function getLeafMenuControls(menu: HTMLElement): HTMLElement[] {
  const candidates = [
    ...menu.querySelectorAll<HTMLElement>(`${menuOptionSel},${submenuTriggerSel}`),
  ].filter(isRendered);
  return candidates.filter((el) => !candidates.some((other) => other !== el && el.contains(other)));
}

function classifyExplicitThinkingLevel(el: HTMLElement, labelText: string): ThinkingLevel | null {
  const attrText = [
    el.getAttribute('data-thinking-level'),
    el.getAttribute('data-level'),
    el.getAttribute('data-value'),
    el.dataset.testId,
    el.getAttribute('data-testid'),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/(?:^|[-_:])(low|standard)(?:$|[-_:])/.test(attrText)) return 'low';
  if (/(?:^|[-_:])(medium|extended)(?:$|[-_:])/.test(attrText)) return 'medium';
  if (/(?:^|[-_:])(high|deep)(?:$|[-_:])/.test(attrText)) return 'high';

  const clean = labelText.toLowerCase();
  if (/^(?:low|standard|低|标准)$/.test(clean)) return 'low';
  if (/^(?:medium|balanced|中|中等|标准思考)$/.test(clean)) return 'medium';
  if (/^(?:high|deep|deep think|高|深入)$/.test(clean)) return 'high';
  return null;
}

function readTierLabel(item: HTMLElement, fallbackLevel: ThinkingLevel): string {
  const primaryEl = item.querySelector(
    '.mode-title,.label,.gds-title-m,.mdc-list-item__primary-text,.mat-button-toggle-label-content',
  );
  const raw = primaryEl
    ? cleanTextExcluding(primaryEl, `${decorationSel},${secondaryTextSel}`)
    : cleanTextExcluding(item, `${decorationSel},${secondaryTextSel}`);
  const text = raw || normalizeSpace(item.getAttribute('aria-label'));
  return text && text.length <= 24 ? text : defaultTierLabel(fallbackLevel);
}

interface ThinkingGroup {
  byLevel: Map<ThinkingLevel, HTMLElement>;
}

function findThinkingGroup(menu: HTMLElement | null): ThinkingGroup | null {
  if (!menu) return null;
  const leaves = getLeafMenuControls(menu).filter(
    (el) => !isModelCandidate(el) && !getSubmenuTrigger(el),
  );
  if (!leaves.length) return null;

  // 1. Explicit attribute/keyword match when unambiguous across options.
  const explicit = new Map<ThinkingLevel, HTMLElement>();
  let explicitCollision = false;
  for (const el of leaves) {
    const primary = cleanTextExcluding(el, `${decorationSel},${secondaryTextSel}`);
    const level = classifyExplicitThinkingLevel(el, primary);
    if (level) {
      if (explicit.has(level)) explicitCollision = true;
      else explicit.set(level, el);
    }
  }
  if (!explicitCollision && explicit.size >= 2) {
    return { byLevel: explicit };
  }

  // 2. Language-agnostic 3-option radio / segmented / separator-delimited group (0=low, 1=medium, 2=high).
  const isRadioLike = (el: HTMLElement) =>
    el.getAttribute('role') === 'menuitemradio' ||
    el.getAttribute('role') === 'radio' ||
    el.matches('mat-button-toggle,gem-menu-item') ||
    el.hasAttribute('aria-checked') ||
    el.hasAttribute('aria-selected') ||
    Boolean(el.querySelector('input[type="radio"]'));

  const radios = leaves.filter(isRadioLike);
  let trio: HTMLElement[] | null = radios.length === 3 ? radios : null;
  if (!trio) {
    const groups: HTMLElement[][] = [];
    for (const el of leaves) {
      const prev = el.previousElementSibling;
      const afterSep =
        prev?.getAttribute('role') === 'separator' ||
        prev?.tagName === 'MAT-DIVIDER' ||
        prev?.tagName === 'HR';
      if (!groups.length || afterSep) groups.push([]);
      groups[groups.length - 1]!.push(el);
    }
    const trios = groups.filter((g) => g.length === 3);
    if (trios.length === 1) trio = trios[0]!;
  }
  if (!trio) return null;

  const byLevel = new Map<ThinkingLevel, HTMLElement>();
  THINKING_LEVELS.forEach((lvl, idx) => {
    byLevel.set(lvl, trio[idx]!);
  });
  return { byLevel };
}

function findThinkingSubmenuTrigger(menu: HTMLElement | null): HTMLElement | null {
  if (!menu) return null;
  const triggers: HTMLElement[] = [];
  for (const el of [...menu.querySelectorAll<HTMLElement>(submenuTriggerSel)].filter(isRendered)) {
    if (isModelCandidate(el)) continue;
    if (!triggers.some((other) => other.contains(el) || el.contains(other))) {
      triggers.push(el);
    }
  }
  return triggers.length === 1 ? triggers[0]! : null;
}

function findThinkingSubmenu(
  mainMenu: HTMLElement | null,
  subTrigger: HTMLElement | null,
): HTMLElement | null {
  if (!subTrigger) return null;
  const controlled = findControlledVisible(subTrigger);
  if (controlled && controlled !== mainMenu) return controlled;

  const trigId = subTrigger.id;
  const menus = [...document.querySelectorAll<HTMLElement>(menuContainerSel)].filter(
    (m) => isRendered(m) && m !== mainMenu && (!mainMenu || !m.contains(mainMenu)),
  );
  if (trigId) {
    const labelled = menus.filter((m) =>
      (m.getAttribute('aria-labelledby') ?? '').split(/\s+/).includes(trigId),
    );
    if (labelled.length === 1) return labelled[0]!;
  }
  const withLevels = menus.filter((m) => findThinkingGroup(m) !== null);
  return withLevels.length === 1 ? withLevels[0]! : null;
}

function isEditorTypingKey(e: KeyboardEvent): boolean {
  if (e.metaKey || e.ctrlKey) {
    return ['v', 'x', 'z', 'y', 'enter', 'backspace', 'delete'].includes(e.key.toLowerCase());
  }
  if (e.altKey) return false;
  return (
    e.key.length === 1 ||
    e.key === 'Process' ||
    e.key === 'Dead' ||
    e.key === 'Enter' ||
    e.key === 'Backspace' ||
    e.key === 'Delete'
  );
}

export function manageModel(getAccount: () => string | null, signal: AbortSignal) {
  let context = '',
    lastPath = '',
    generation = 0,
    tried = false,
    manual = false,
    userTouchedMenu = false,
    busy = false,
    cachedAccount = '',
    cachedModel: Model | null | undefined,
    cacheRev = 0,
    cloakTimer = 0,
    silentWatchdog = 0;

  const scope = () => JSON.stringify([getAccount(), location.pathname]);
  const pref = () => getAccount() + ':model';

  function uncloakButton() {
    window.clearTimeout(cloakTimer);
    cloakTimer = 0;
    document.documentElement.removeAttribute(CLOAKED_BTN_ATTR);
  }

  function clearSilentMode() {
    uncloakButton();
    window.clearTimeout(silentWatchdog);
    silentWatchdog = 0;
    document.documentElement.removeAttribute(SILENT_MENU_ATTR);
  }

  function enterSilentMode(cloakButton: boolean) {
    window.clearTimeout(silentWatchdog);
    document.documentElement.setAttribute(SILENT_MENU_ATTR, '');
    silentWatchdog = window.setTimeout(clearSilentMode, SILENT_WATCHDOG_MS);
    if (cloakButton) {
      window.clearTimeout(cloakTimer);
      document.documentElement.setAttribute(CLOAKED_BTN_ATTR, '');
      cloakTimer = window.setTimeout(() => {
        cloakTimer = 0;
        document.documentElement.removeAttribute(CLOAKED_BTN_ATTR);
      }, MAX_BTN_CLOAK_MS);
    }
  }

  function warmModelCache(acct: string | null) {
    if (!acct) {
      cachedAccount = '';
      cachedModel = null;
      cacheRev++;
      return;
    }
    if (cachedAccount === acct) return;
    cachedAccount = acct;
    cachedModel = undefined;
    const rev = ++cacheRev;
    const key = acct + ':model';
    void chrome.storage?.local
      ?.get(key)
      .then((stored) => {
        if (cacheRev === rev && cachedAccount === acct && cachedModel === undefined) {
          const val = stored?.[key] as Model | undefined;
          cachedModel = val && typeof val.id === 'string' ? val : null;
        }
      })
      .catch(() => {});
  }

  const onStorageChanged = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ) => {
    if (area !== 'local' || !cachedAccount) return;
    const key = cachedAccount + ':model';
    if (Object.hasOwn(changes, key)) {
      cacheRev++;
      const next = changes[key]?.newValue as Model | undefined;
      cachedModel = next && typeof next.id === 'string' ? next : null;
    }
  };
  chrome.storage?.onChanged?.addListener(onStorageChanged);
  signal.addEventListener('abort', () => {
    clearSilentMode();
    if (chrome.runtime?.id) chrome.storage?.onChanged?.removeListener(onStorageChanged);
  });

  function trigger(): HTMLElement | null {
    const all = [...document.querySelectorAll<HTMLElement>(modelSelector)].filter(
      (el) =>
        isRendered(el) &&
        !el.closest('[data-dag-ui],[role="dialog"],[role="menu"],immersive-editor'),
    );
    if (!all.length) return null;
    if (all.length === 1) return all[0]!;
    const ed = editor();
    const composer = ed?.closest(
      'input-container,.input-area-container,[data-test-id="input-area"]',
    );
    const scoped = composer ? all.filter((b) => composer.contains(b)) : [];
    return scoped.length === 1 ? scoped[0]! : all[0]!;
  }

  async function closeMenu(t: HTMLElement, submenu?: HTMLElement | null) {
    const activeMenu = findOpenModeMenu(t);
    const liveSub =
      (submenu && isRendered(submenu) ? submenu : null) ??
      findThinkingSubmenu(activeMenu, findThinkingSubmenuTrigger(activeMenu));
    if (liveSub && isRendered(liveSub)) {
      liveSub.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          which: 27,
          bubbles: true,
          cancelable: true,
        }),
      );
      await Promise.resolve();
    }
    const stillOpen = () =>
      isMenuOpen(t) ||
      Boolean(liveSub && isRendered(liveSub)) ||
      Boolean(document.querySelector('.cdk-overlay-backdrop.cdk-overlay-backdrop-showing'));
    if (!stillOpen()) return;
    for (const backdrop of [
      ...document.querySelectorAll<HTMLElement>(
        '.cdk-overlay-backdrop.cdk-overlay-backdrop-showing',
      ),
    ].reverse()) {
      if (!stillOpen()) break;
      backdrop.click();
      await Promise.resolve();
    }
    if (!stillOpen()) return;
    const menu = findOpenModeMenu(t);
    if (menu) {
      menu.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          which: 27,
          bubbles: true,
          cancelable: true,
        }),
      );
      await Promise.resolve();
    }
    if (isMenuOpen(t)) t.click();
  }

  async function resolveOpenThinkingGroup(
    t: HTMLElement,
    appearMs = 150,
    submenuMs = 750,
  ): Promise<{ group: ThinkingGroup; submenu: HTMLElement | null } | null> {
    let subTrigger: HTMLElement | null = null;
    let mainMenu: HTMLElement | null = null;
    try {
      const entry = await waitFor(() => {
        const liveMain = findOpenModeMenu(t);
        const inline = findThinkingGroup(liveMain);
        if (inline) return { kind: 'inline' as const, group: inline };
        const trig = findThinkingSubmenuTrigger(liveMain);
        if (isLiveControlReady(trig)) {
          return { kind: 'sub' as const, trig, mainMenu: liveMain };
        }
        return null;
      }, appearMs);
      if (entry.kind === 'inline') return { group: entry.group, submenu: null };
      subTrigger = entry.trig;
      mainMenu = entry.mainMenu;
    } catch {
      return null;
    }

    const existingSub = findThinkingSubmenu(mainMenu, subTrigger);
    const existingGroup = findThinkingGroup(existingSub);
    if (existingGroup) return { group: existingGroup, submenu: existingSub };

    subTrigger.click();
    let hovered = false;
    try {
      return await waitFor(() => {
        const liveMain = findOpenModeMenu(t) ?? mainMenu;
        const liveTrig = findThinkingSubmenuTrigger(liveMain) ?? subTrigger;
        const sub = findThinkingSubmenu(liveMain, liveTrig);
        const grp = findThinkingGroup(sub) ?? findThinkingGroup(liveMain);
        if (grp) return { group: grp, submenu: sub };
        if (!hovered && liveTrig.getAttribute('aria-expanded') !== 'true') {
          hovered = true;
          liveTrig.dispatchEvent(new MouseEvent('mouseenter'));
          liveTrig.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        }
        return null;
      }, submenuMs);
    } catch {
      return null;
    }
  }

  function captureEditorFocus(): boolean {
    if (document.hidden || !document.hasFocus()) return false;
    const ed = editor();
    const active = document.activeElement;
    return Boolean(ed && (active === ed || ed.contains(active)));
  }

  function restoreEditorFocus() {
    if (userTouchedMenu || document.hidden || !document.hasFocus()) return;
    const ed = editor();
    if (!isLiveControlReady(ed)) return;
    const active = document.activeElement;
    if (ed === active || ed.contains(active)) return;
    ed.focus({ preventScroll: true });
  }

  function watchManual(e: Event) {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest(newSelector)) {
      if (e.type === 'click') {
        manual = false;
        userTouchedMenu = false;
        tried = false;
        generation++;
        clearSilentMode();
      }
      return;
    }
    if (!e.isTrusted) return;
    if (e.target.closest(`${itemSel},${modelSelector},${menuContainerSel},${menuOptionSel}`)) {
      userTouchedMenu = true;
      manual = true;
      generation++;
      clearSilentMode();
      return;
    }
    if (
      (e.type === 'input' || e.type === 'paste' || e.type === 'compositionstart') &&
      editor()?.contains(e.target)
    ) {
      manual = true;
      generation++;
      uncloakButton();
      if (!busy) clearSilentMode();
    }
  }

  for (const type of ['pointerdown', 'click', 'input', 'paste', 'compositionstart'])
    document.addEventListener(type, watchManual, { capture: true, signal });
  document.addEventListener(
    'keydown',
    (e) => {
      if (!e.isTrusted || !document.documentElement.hasAttribute(SILENT_MENU_ATTR)) return;
      const inEditor = Boolean(
        document.activeElement && editor()?.contains(document.activeElement),
      );
      if (e.key === 'Escape' || (inEditor && isEditorTypingKey(e))) {
        manual = true;
        generation++;
        uncloakButton();
        if (!busy) clearSilentMode();
      }
    },
    { capture: true, signal },
  );

  async function remember() {
    const acct = getAccount(),
      t = trigger();
    if (!t || !acct)
      throw new Error(
        uiText('Sign in and select a model in a Gemini chat', '请在登录后的 Gemini 聊天页选择模型'),
      );
    generation++;
    manual = true;
    const owned = !isMenuOpen(t);
    const closedSnap = owned ? readTriggerSnapshot(t) : null;
    let openedSubmenu: HTMLElement | null = null;
    if (owned) {
      enterSilentMode(false);
      t.click();
    }
    try {
      const item = await waitFor(() => {
        const menu = findOpenModeMenu(t);
        return selected(menu ? options(menu) : options());
      });
      const base = modelOf(item);
      if (!base || getAccount() !== acct)
        throw new Error(uiText('Could not save the current model', '当前模型暂时无法保存'));

      let thinkingLevel: ThinkingLevel | undefined;
      let thinkingLabel: string | undefined;
      const tierInfo = await resolveOpenThinkingGroup(t, 150, 450);
      if (tierInfo) {
        openedSubmenu = tierInfo.submenu;
        for (const [lvl, el] of tierInfo.group.byLevel) {
          if (isItemSelected(el)) {
            thinkingLevel = lvl;
            thinkingLabel = readTierLabel(el, lvl);
            break;
          }
        }
      }

      if (owned) await closeMenu(t, openedSubmenu);
      openedSubmenu = null;
      const snap = closedSnap ?? (owned ? readTriggerSnapshot(trigger() ?? t) : null);

      const saved: Model = {
        ...base,
        ...(thinkingLevel ? { thinkingLevel } : {}),
        ...(thinkingLabel ? { thinkingLabel } : {}),
        ...(snap && (snap.primary || snap.full)
          ? { triggerPrimary: thinkingLevel ? snap.primary : snap.full }
          : {}),
        ...(snap?.badge ? { triggerBadge: snap.badge } : {}),
      };

      cachedAccount = acct;
      cachedModel = saved;
      cacheRev++;
      await chrome.storage.local.set({ [acct + ':model']: saved });
      const summary = formatModelSummary(saved) ?? saved.label;
      notice(uiText('Preferred model set to ', '常用模型已设为 ') + summary);
      return summary;
    } finally {
      if (owned) await closeMenu(t, openedSubmenu);
      clearSilentMode();
    }
  }

  async function apply(t: HTMLElement, gen: number, preloaded: Model | undefined) {
    const acct = getAccount(),
      key = pref(),
      stamp = scope(),
      readRev = cacheRev;
    const valid = () =>
      !signal.aborted && generation === gen && scope() === stamp && !manual && newChat();

    const m = preloaded ?? ((await chrome.storage.local.get(key))[key] as Model | undefined);
    if (cacheRev === readRev && cachedAccount === acct && cachedModel === undefined) {
      cachedModel = m && typeof m.id === 'string' ? m : null;
    }
    if (
      !m ||
      !valid() ||
      isMenuOpen(t) ||
      document.querySelector('[role="dialog"],[aria-modal="true"]') ||
      textOf(editor() ?? document.createElement('div'))
    ) {
      clearSilentMode();
      return;
    }

    const liveTrigger = () => trigger() ?? t;
    if (canSkipViaTrigger(liveTrigger(), m)) {
      clearSilentMode();
      return;
    }

    const hadFocus = captureEditorFocus();
    enterSilentMode(true);
    let owned = false;
    let openedSubmenu: HTMLElement | null = null;

    const currentModelItems = () => {
      const btn = liveTrigger();
      const menu = findOpenModeMenu(btn);
      return menu ? options(menu) : options();
    };

    const matchModelItem = (items: HTMLElement[]) => {
      const byId = items.find((e) => modelOf(e)?.id === m.id);
      if (byId) return byId;
      const byLabel = items.filter((e) => modelOf(e)?.label === m.label);
      return byLabel.length === 1 ? byLabel[0]! : undefined;
    };

    try {
      liveTrigger().click();
      owned = true;
      const items = await waitFor(() => {
        if (!valid()) return [];
        const list = currentModelItems();
        return list.length ? list : null;
      });
      if (!valid()) return;

      const item = matchModelItem(items);
      if (!item) {
        notice(uiText('Preferred model unavailable for this account', '常用模型在当前帐号不可用'));
        return;
      }
      const targetId = modelOf(item)?.id ?? m.id;

      if (selected(items) !== item) {
        item.click();
        await waitFor(
          () => !valid() || !isMenuOpen(liveTrigger()) || selected(currentModelItems()) === item,
        );
        if (!valid()) return;

        // Current trigger text can be a marketing name, distinct from the menu label, and
        // switching models closes the menu and resets thinking level to default. Re-open invisibly
        // to verify the site-selected model ID (and apply thinking level in the same pass if set).
        const triggerConfirmed =
          !m.thinkingLevel && canSkipViaTrigger(liveTrigger(), { ...m, id: targetId });
        if (!triggerConfirmed) {
          if (!isMenuOpen(liveTrigger())) liveTrigger().click();
          const result = await waitFor(() => (!valid() ? item : selected(currentModelItems())));
          if (!valid()) return;
          if (modelOf(result)?.id !== targetId) {
            notice(
              uiText('Gemini did not switch to the preferred model', 'Gemini 未切换到常用模型'),
            );
            return;
          }
        }
      }

      if (m.thinkingLevel && valid()) {
        if (!isMenuOpen(liveTrigger())) liveTrigger().click();
        const tierInfo = await resolveOpenThinkingGroup(liveTrigger());
        if (!valid()) return;
        if (tierInfo) {
          openedSubmenu = tierInfo.submenu;
          const tierItem = tierInfo.group.byLevel.get(m.thinkingLevel);
          if (!isLiveControlReady(tierItem)) {
            notice(uiText('Preferred thinking level unavailable', '常用思考档位当前不可用'));
            return;
          }
          if (!isItemSelected(tierItem)) {
            tierItem.click();
            await waitFor(() => {
              if (!valid()) return true;
              const btn = liveTrigger();
              if (!isMenuOpen(btn)) return true;
              const liveMenu = findOpenModeMenu(btn);
              const liveSub = findThinkingSubmenu(liveMenu, findThinkingSubmenuTrigger(liveMenu));
              openedSubmenu = liveSub;
              const liveGroup = findThinkingGroup(liveSub) ?? findThinkingGroup(liveMenu);
              const liveItem = liveGroup?.byLevel.get(m.thinkingLevel!);
              return Boolean(liveItem && isItemSelected(liveItem));
            });
          }
        }
      }
    } catch {
      if (valid())
        notice(
          uiText('Could not confirm the model selected in Gemini', '未能确认 Gemini 的模型选择'),
        );
    } finally {
      if (owned && !userTouchedMenu && !signal.aborted) {
        await closeMenu(liveTrigger(), openedSubmenu);
      }
      clearSilentMode();
      if (hadFocus) restoreEditorFocus();
    }
  }

  function sync() {
    const acct = getAccount();
    warmModelCache(acct);
    const id = scope();
    lastPath = location.pathname;
    if (context !== id) {
      context = id;
      generation++;
      tried = false;
      manual = false;
      userTouchedMenu = false;
      clearSilentMode();
    }
    const t = trigger();
    if (!acct || !newChat() || tried || manual || busy || !isLiveControlReady(t) || !editor())
      return;
    if (cachedModel === null) {
      tried = true;
      return;
    }
    if (cachedModel && canSkipViaTrigger(t, cachedModel)) {
      tried = true;
      return;
    }
    if (
      cachedModel &&
      !isMenuOpen(t) &&
      !document.querySelector('[role="dialog"],[aria-modal="true"]') &&
      !textOf(editor()!)
    ) {
      // Pre-paint cloak when cachedModel is already warm in memory so the wrong default model
      // name never flashes for even a single frame.
      enterSilentMode(true);
    }
    tried = true;
    busy = true;
    void apply(t, generation, cachedModel ?? undefined).finally(() => {
      busy = false;
    });
  }

  return {
    remember,
    async forget() {
      const acct = getAccount();
      if (acct) {
        cachedAccount = acct;
        cachedModel = null;
        cacheRev++;
        await chrome.storage.local.remove(acct + ':model');
      }
      notice(uiText('Preferred model cleared', '已清除常用模型'));
    },
    sync,
    syncImmediate() {
      if (busy || ((tried || manual) && lastPath === location.pathname)) return;
      sync();
    },
  };
}
