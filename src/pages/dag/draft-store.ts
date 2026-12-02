export interface Draft {
  text: string;
  at: number;
  writer: string;
}
export async function storeDraft(key: string, next: Draft, expected?: Draft) {
  if (!/^dag:acct:[a-z0-9]+:draft:[\w-]+$/.test(key)) throw new Error('无法识别草稿位置');
  return navigator.locks.request(key, async () => {
    const old = (await chrome.storage.local.get(key))[key] as Draft | undefined;
    if (expected && (old?.at !== expected.at || old?.writer !== expected.writer)) return false;
    if (old && old.at > next.at) return false;
    // Keep the revision of a cleared draft so an older tab cannot resurrect it.
    await chrome.storage.local.set({ [key]: next });
    return true;
  });
}
