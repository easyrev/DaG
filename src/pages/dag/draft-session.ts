import type { Draft } from './draft-store';

const isSlot = (value: unknown): value is string =>
  typeof value === 'string' && /^new-[\w-]+$/.test(value);

// Caller holds the account lock. A duplicated page inherits sessionStorage,
// but its extension sender has a different tab ID.
export async function tabDraftSlot(account: string, tab: number, hint?: string) {
  const session = chrome.storage.session;
  const ownersKey = account + ':draft-owners';
  const owners = ((await session.get(ownersKey))[ownersKey] ?? {}) as Record<string, number>;
  const existing = Object.keys(owners).find((slot) => owners[slot] === tab);
  if (existing) return existing;
  const slot = isSlot(hint) && !Object.hasOwn(owners, hint) ? hint : 'new-' + crypto.randomUUID();
  await session.set({ [ownersKey]: { ...owners, [slot]: tab } });
  return slot;
}

export async function rotateTabDraftSlot(account: string, tab: number) {
  const session = chrome.storage.session;
  const ownersKey = account + ':draft-owners';
  const owners = {
    ...(((await session.get(ownersKey))[ownersKey] ?? {}) as Record<string, number>),
  };
  for (const [slot, ownerTab] of Object.entries(owners)) {
    if (ownerTab === tab) delete owners[slot];
  }
  const fresh = 'new-' + crypto.randomUUID();
  owners[fresh] = tab;
  await session.set({ [ownersKey]: owners });
  return fresh;
}

export async function claimLegacyDraft(account: string, slotKey: string) {
  const legacyKey = account + ':draft:new';
  const values = await chrome.storage.local.get([legacyKey, slotKey]);
  const legacy = values[legacyKey] as Draft | undefined;
  if (legacy?.text && !values[slotKey]) {
    await chrome.storage.local.set({ [slotKey]: legacy, [legacyKey]: { ...legacy, text: '' } });
    return legacy;
  }
  return values[slotKey] as Draft | undefined;
}
