import { uiText } from './locale';
import { editor, modelSelector, newChat, newSelector, textOf, waitFor } from './gemini';
import { notice } from './ui';
export interface Model {
  id: string;
  label: string;
}
const itemSel = '[data-mode-id],[role="menuitemradio"][data-test-id^="bard-mode-option-"]';
const options = () =>
  [...document.querySelectorAll<HTMLElement>(itemSel)].filter(
    (e) => e.getBoundingClientRect().width > 0,
  );
export function modelOf(item: HTMLElement): Model | null {
  const id = item.dataset.modeId || item.dataset.testId?.replace(/^bard-mode-option-/, '');
  if (!id || /upsell|upgrade/i.test(id) || item.getAttribute('aria-disabled') === 'true')
    return null;
  return {
    id,
    label: (
      item.querySelector('.mode-title,.label,.gds-title-m')?.textContent ||
      item.getAttribute('aria-label') ||
      id
    ).trim(),
  };
}
const selected = (items: HTMLElement[]) =>
  items.find(
    (e) =>
      e.getAttribute('aria-checked') === 'true' ||
      e.getAttribute('aria-selected') === 'true' ||
      e.matches('.selected') ||
      !!e.querySelector('.selected'),
  );
export function manageModel(getAccount: () => string | null, signal: AbortSignal) {
  let context = '',
    generation = 0,
    tried = false,
    manual = false,
    busy = false;
  const scope = () => JSON.stringify([getAccount(), location.pathname]);
  const pref = () => getAccount() + ':model';
  const trigger = () => document.querySelector<HTMLElement>(modelSelector);
  function close(t: HTMLElement) {
    if (!options().length) return;
    const backdrop = document.querySelector<HTMLElement>(
      '.cdk-overlay-backdrop.cdk-overlay-backdrop-showing',
    );
    if (backdrop) backdrop.click();
    else t.click();
  }
  function watchManual(e: Event) {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    if (e.target.closest(newSelector)) {
      manual = false;
      tried = false;
      generation++;
      return;
    }
    if (
      e.target.closest(itemSel + ',' + modelSelector) ||
      (e.type === 'input' && !manual && editor()?.contains(e.target))
    ) {
      manual = true;
      generation++;
    }
  }
  for (const type of ['pointerdown', 'click', 'input'])
    document.addEventListener(type, watchManual, { capture: true, signal });
  async function remember() {
    const acct = getAccount(),
      t = trigger();
    if (!t || !acct)
      throw new Error(
        uiText('Sign in and select a model in a Gemini chat', '请在登录后的 Gemini 聊天页选择模型'),
      );
    generation++;
    manual = true;
    const owned = !options().length;
    if (owned) t.click();
    try {
      const item = await waitFor(() => selected(options()));
      const model = modelOf(item);
      if (!model || getAccount() !== acct)
        throw new Error(uiText('Could not save the current model', '当前模型暂时无法保存'));
      await chrome.storage.local.set({ [acct + ':model']: model });
      notice(uiText('Preferred model set to ', '常用模型已设为 ') + model.label);
      return model.label;
    } finally {
      if (owned) close(t);
    }
  }
  async function apply(t: HTMLElement, gen: number) {
    const key = pref(),
      stamp = scope();
    const valid = () =>
      !signal.aborted && generation === gen && scope() === stamp && !manual && newChat();
    const m = (await chrome.storage.local.get(key))[key] as Model | undefined;
    if (!m || !valid() || options().length || textOf(editor() ?? document.createElement('div')))
      return;
    let owned = false;
    try {
      t.click();
      owned = true;
      const items = await waitFor(() => (options().length ? options() : null));
      if (!valid()) return;
      const item = items.find((e) => modelOf(e)?.id === m.id);
      if (!item) {
        notice(uiText('Preferred model unavailable for this account', '常用模型在当前帐号不可用'));
        return;
      }
      if (selected(items) === item) return;
      item.click();
      await waitFor(() => !options().length || selected(options()) === item);
      if (!valid()) return;
      // Current trigger text can be a marketing name, distinct from the menu label. Read the selected ID.
      if (!options().length) t.click();
      const result = await waitFor(() => selected(options()));
      if (valid() && modelOf(result)?.id !== m.id)
        notice(uiText('Gemini did not switch to the preferred model', 'Gemini 未切换到常用模型'));
    } catch {
      if (valid())
        notice(
          uiText('Could not confirm the model selected in Gemini', '未能确认 Gemini 的模型选择'),
        );
    } finally {
      if (owned && valid()) close(t);
    }
  }
  return {
    remember,
    async forget() {
      if (getAccount()) await chrome.storage.local.remove(pref());
      notice(uiText('Preferred model cleared', '已清除常用模型'));
    },
    sync() {
      const id = scope();
      if (context !== id) {
        context = id;
        generation++;
        tried = false;
        manual = false;
      }
      const t = trigger();
      if (!getAccount() || !newChat() || tried || manual || busy || !t || !editor()) return;
      tried = true;
      busy = true;
      void apply(t, generation).finally(() => {
        busy = false;
      });
    },
  };
}
