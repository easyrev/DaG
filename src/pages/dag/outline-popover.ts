import { uiText } from './locale';
import { node } from './ui';

export interface OutlinePopoverEntry {
  id: string;
  index: number;
  total: number;
  label: string;
  starred: boolean | null;
  active: boolean;
}

interface OutlinePopoverOptions {
  root: ShadowRoot;
  rail: HTMLElement;
  onJump: (id: string) => void;
  onToggleStar: (id: string) => void;
}

const CLOSE_GRACE_MS = 140;
const VIEWPORT_MARGIN = 12;
const RAIL_GAP = 10;
const STAR_PATH =
  'M12 3.4l2.58 5.23 5.77.84-4.18 4.07.99 5.75L12 16.58 6.84 19.3l.99-5.75-4.18-4.07 5.77-.84z';

function createStarSvg() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', STAR_PATH);
  svg.append(path);
  return svg;
}

/**
 * Interactive HoverCard-style Timeline preview component mounted in Top Layer (`[popover="manual"]`).
 * Eliminates width-jumping, pointer-leave gap flicker, and overflow clipping while exposing
 * one-click turn pinning and click-through navigation.
 */
export function createOutlinePopover({ root, rail, onJump, onToggleStar }: OutlinePopoverOptions) {
  const card = node('div', 'preview');
  card.id = 'dag-question-preview';
  card.popover = 'manual';
  card.setAttribute('role', 'dialog');
  card.hidden = true;

  const head = node('div', 'preview-head');
  const meta = node('div', 'preview-meta');
  const indexBadge = node('span', 'preview-index');
  const currentBadge = node('span', 'preview-current');
  meta.append(indexBadge, currentBadge);

  const starBtn = node('button', 'preview-star');
  starBtn.type = 'button';
  starBtn.append(createStarSvg());
  head.append(meta, starBtn);

  const bodyBtn = node('button', 'preview-body');
  bodyBtn.type = 'button';
  const bodyText = node('span', 'preview-text');
  bodyBtn.append(bodyText);

  card.append(head, bodyBtn);

  let currentId = '';
  let anchorEl: HTMLElement | null = null;
  let closeTimer = 0;
  let pointerInsideCard = false;

  function clearCloseTimer() {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = 0;
    }
  }

  function syncStarUi(starred: boolean | null) {
    starBtn.disabled = starred === null;
    starBtn.toggleAttribute('data-starred', starred === true);
    starBtn.setAttribute('aria-pressed', String(starred === true));
    const label = starred
      ? uiText('Unpin turn', '取消重点标记')
      : uiText('Pin turn', '标记重点提问');
    starBtn.title = label;
    starBtn.setAttribute('aria-label', label);
  }

  function positionNear(mark: HTMLElement, animateGlide: boolean) {
    const railRect = rail.getBoundingClientRect();
    const markRect = mark.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const cardWidth = cardRect.width || 288;
    const cardHeight = cardRect.height || 84;

    if (railRect.width === 0 && markRect.width === 0) return;

    const anchorLeft = railRect.width > 0 ? railRect.left : markRect.left;
    const left = Math.max(VIEWPORT_MARGIN, anchorLeft - cardWidth - RAIL_GAP);
    const idealTop = markRect.top + markRect.height / 2 - cardHeight / 2;
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - VIEWPORT_MARGIN - cardHeight);
    const clampedTop = Math.max(VIEWPORT_MARGIN, Math.min(idealTop, maxTop));

    card.toggleAttribute('data-gliding', animateGlide);
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(clampedTop)}px`;
  }

  function show(mark: HTMLElement, entry: OutlinePopoverEntry) {
    clearCloseTimer();
    const wasVisible = !card.hidden;
    if (anchorEl && anchorEl !== mark) {
      anchorEl.removeAttribute('data-preview');
      anchorEl.removeAttribute('aria-describedby');
    }

    currentId = entry.id;
    anchorEl = mark;
    mark.setAttribute('data-preview', '');
    mark.setAttribute('aria-describedby', card.id);

    indexBadge.textContent = uiText(
      `Q${entry.index} / ${entry.total}`,
      `第 ${entry.index} / ${entry.total} 问`,
    );
    currentBadge.textContent = uiText('Current', '当前');
    currentBadge.hidden = !entry.active;
    card.setAttribute('aria-label', indexBadge.textContent);
    syncStarUi(entry.starred);
    bodyText.textContent = entry.label;
    bodyBtn.title = uiText('Jump to this question', '跳转到此提问');

    card.hidden = false;
    try {
      if (typeof card.showPopover === 'function' && !card.matches(':popover-open')) {
        card.showPopover();
      }
    } catch {
      /* Fallback to standard Shadow-DOM positioning when Popover API is unavailable (e.g. jsdom). */
    }
    positionNear(mark, wasVisible);
  }

  function hideImmediate() {
    clearCloseTimer();
    pointerInsideCard = false;
    if (anchorEl) {
      anchorEl.removeAttribute('data-preview');
      anchorEl.removeAttribute('aria-describedby');
      anchorEl = null;
    }
    currentId = '';
    card.removeAttribute('data-gliding');
    try {
      if (typeof card.hidePopover === 'function' && card.matches(':popover-open')) {
        card.hidePopover();
      }
    } catch {
      /* Ignore disconnected popover errors. */
    }
    card.hidden = true;
  }

  function scheduleHide() {
    clearCloseTimer();
    closeTimer = window.setTimeout(() => {
      closeTimer = 0;
      if (pointerInsideCard || card.contains(root.activeElement)) return;
      if (anchorEl && root.activeElement === anchorEl) return;
      hideImmediate();
    }, CLOSE_GRACE_MS);
  }

  card.addEventListener('focusout', scheduleHide);

  card.addEventListener('pointerenter', () => {
    pointerInsideCard = true;
    clearCloseTimer();
  });

  card.addEventListener('pointerleave', () => {
    pointerInsideCard = false;
    scheduleHide();
  });

  starBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!currentId) return;
    onToggleStar(currentId);
  });

  bodyBtn.addEventListener('click', () => {
    if (!currentId) return;
    onJump(currentId);
  });

  return {
    el: card,
    get currentId() {
      return currentId;
    },
    show,
    hideImmediate,
    scheduleHide,
    cancelHide: clearCloseTimer,
    reposition() {
      if (!card.hidden && anchorEl?.isConnected) {
        positionNear(anchorEl, false);
      }
    },
  };
}
