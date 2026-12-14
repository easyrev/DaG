import { uiText } from './locale';
import { claimLegacyDraft, rotateTabDraftSlot, tabDraftSlot } from './draft-session';
import { recoveryKey, storeDraft, saveDraft, syncNewDraftIndex, type Draft } from './draft-store';

export interface DraftOperation {
  key: string;
  hint?: string;
  op?: 'read' | 'promote' | 'quarantine' | 'remember' | 'forget';
  destination?: string;
  value?: Draft;
  expected?: Draft;
}

export function handleDraft(message: DraftOperation, tab: number) {
  const match = /^(dag:acct:[a-z0-9]+):draft:([\w-]+)$/.exec(message.key);
  if (!match) throw Error(uiText('Could not identify the draft location', '无法识别草稿位置'));
  const [, account, id] = match;
  if (id !== 'new' && !message.op && message.value)
    return storeDraft(message.key, message.value, message.expected);
  return navigator.locks.request(account + ':draft', async () => {
    if (message.op === 'remember' || message.op === 'forget') {
      const draft = message.expected;
      if (!draft?.text) return;
      const key = recoveryKey(account);
      const stored = ((await chrome.storage.local.get(key))[key] ?? []) as Draft[];
      const next = stored.filter((d) => d.at !== draft.at || d.writer !== draft.writer);
      if (message.op === 'remember') next.push(draft);
      await chrome.storage.local.set({ [key]: next });
      return;
    }
    const slot = id === 'new' ? await tabDraftSlot(account, tab, message.hint) : undefined;
    const key = slot ? account + ':draft:' + slot : message.key;
    if (message.op === 'read') {
      const draft = slot
        ? await claimLegacyDraft(account, key)
        : (await chrome.storage.local.get(key))[key];
      return { slot, draft };
    }
    if (message.op === 'quarantine') {
      const expected = message.expected;
      if (!expected || !message.value) return { slot };
      // A failed recovery write must never cost the user the only saved copy.
      // Check it under the same account lock, including during page unload.
      const copies = recoveryKey(account);
      const rows = await chrome.storage.local.get([key, copies]);
      const backedUp = ((rows[copies] ?? []) as Draft[]).some(
        (d) => d.at === expected.at && d.writer === expected.writer,
      );
      if (rows[key]?.text && (!backedUp || !(await saveDraft(key, message.value, expected)))) {
        // Also retain the slot when it already holds a newer follow-up.
        return { slot, backedUp };
      }
      return { slot: slot && (await rotateTabDraftSlot(account, tab)), backedUp };
    }
    if (message.op === 'promote') {
      const destination = message.destination;
      if (
        !slot ||
        !destination ||
        !/^[\w-]+$/.test(destination) ||
        destination === 'new' ||
        !message.expected ||
        !message.value
      )
        throw Error(uiText('Could not move the draft', '无法迁移草稿'));
      const target = account + ':draft:' + destination;
      const rows = await chrome.storage.local.get([key, target]);
      const source = rows[key] as Draft | undefined;
      const existing = rows[target] as Draft | undefined;
      let moved: Draft | undefined;
      if (source && source.at <= message.value.at) {
        // A later edit in the established thread wins. Commit the transfer and
        // retire the temporary copy in one atomic storage write so an interrupted
        // worker never clears source without persisting target.
        const sent = source.at === message.expected.at && source.writer === message.expected.writer;
        const changes: Record<string, Draft> = { [key]: message.value };
        if (source.text && !sent && (!existing || existing.at < source.at)) {
          changes[target] = source;
          moved = source;
        }
        await chrome.storage.local.set(changes);
        await syncNewDraftIndex(key, message.value).catch(() => {});
      }
      const nextSlot = await rotateTabDraftSlot(account, tab);
      return { slot: nextSlot, moved };
    }
    if (!message.value) throw Error(uiText('Draft missing', '缺少草稿'));
    return saveDraft(key, message.value, message.expected);
  });
}
