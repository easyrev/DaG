const SHOW_DELAY_MS = 220;
const WARM_DELAY_MS = 60;
const WARM_WINDOW_MS = 320;
const VIEWPORT_MARGIN = 10;
const SIDE_GAP = 8;

export function attachTitleTooltip(root: ShadowRoot, signal: AbortSignal) {
  const tip = document.createElement('div');
  tip.className = 'title-tip';
  tip.popover = 'manual';
  tip.setAttribute('role', 'tooltip');

  let activeTarget: HTMLElement | null = null;
  let timer = 0;
  let lastHiddenAt = 0;

  function clearTimer() {
    if (timer) {
      clearTimeout(timer);
      timer = 0;
    }
  }

  function hide(recordWarm = true) {
    clearTimer();
    const wasOpen = tip.isConnected && tip.matches(':popover-open');
    if (wasOpen) {
      try {
        tip.hidePopover();
      } catch {
        /* Ignore popover teardown errors when disconnected. */
      }
      if (recordWarm) lastHiddenAt = Date.now();
    }
    tip.remove();
    activeTarget = null;
  }

  function isTruncated(target: HTMLElement): string | null {
    const labelEl = target.querySelector<HTMLElement>('.truncate') ?? target;
    const text = (labelEl.textContent ?? '').trim();
    if (!text) return null;
    if (labelEl.scrollWidth <= labelEl.clientWidth + 1) return null;
    return text;
  }

  function showFor(target: HTMLElement, text: string) {
    if (signal.aborted || !target.isConnected) return;
    if (root.querySelector('.menu:popover-open')) return;

    tip.textContent = text;
    if (!tip.isConnected) root.append(tip);
    try {
      if (!tip.matches(':popover-open')) tip.showPopover();
    } catch {
      tip.remove();
      return;
    }

    const row = target.closest<HTMLElement>('.row') ?? target;
    const rect = row.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();

    let left = rect.right + SIDE_GAP;
    if (left + tipRect.width > window.innerWidth - VIEWPORT_MARGIN) {
      left = Math.max(VIEWPORT_MARGIN, window.innerWidth - VIEWPORT_MARGIN - tipRect.width);
    }

    let top = rect.top + (rect.height - tipRect.height) / 2;
    top = Math.max(
      VIEWPORT_MARGIN,
      Math.min(top, window.innerHeight - VIEWPORT_MARGIN - tipRect.height),
    );

    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
  }

  function schedule(target: HTMLElement, immediate = false) {
    if (root.querySelector('.menu:popover-open')) {
      hide(false);
      return;
    }
    const text = isTruncated(target);
    if (!text) {
      hide(false);
      return;
    }
    if (activeTarget === target && tip.isConnected && tip.matches(':popover-open')) return;
    clearTimer();
    activeTarget = target;
    const warm = Date.now() - lastHiddenAt < WARM_WINDOW_MS;
    const delay = immediate ? 0 : warm ? WARM_DELAY_MS : SHOW_DELAY_MS;
    if (delay === 0) {
      showFor(target, text);
    } else {
      timer = window.setTimeout(() => {
        timer = 0;
        if (activeTarget === target) showFor(target, text);
      }, delay);
    }
  }

  const matchTarget = (el: EventTarget | null) =>
    el instanceof Element ? el.closest<HTMLElement>('.filed, .folder-toggle') : null;

  root.addEventListener(
    'pointerover',
    (e) => {
      const target = matchTarget(e.target);
      if (target) {
        if (target !== activeTarget) schedule(target, false);
      } else if (activeTarget) {
        hide(true);
      }
    },
    { signal },
  );

  root.addEventListener(
    'pointerout',
    (e) => {
      if (!activeTarget) return;
      const related = (e as PointerEvent).relatedTarget;
      const next = matchTarget(related);
      if (!next || next !== activeTarget) hide(true);
    },
    { signal },
  );

  root.addEventListener(
    'focusin',
    (e) => {
      const target = matchTarget(e.target);
      if (target && target.matches(':focus-visible')) schedule(target, true);
    },
    { signal },
  );

  root.addEventListener(
    'focusout',
    () => {
      if (activeTarget) hide(false);
    },
    { signal },
  );

  for (const type of ['pointerdown', 'click', 'dragstart']) {
    root.addEventListener(type, () => hide(false), { capture: true, signal });
  }

  window.addEventListener('scroll', () => hide(false), { capture: true, passive: true, signal });
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') hide(false);
    },
    { signal },
  );
  signal.addEventListener('abort', () => hide(false));

  return { hide: () => hide(false) };
}
