import type { Packet } from '../dag/extract';
import { putPacket, removePacket } from '../dag/packets';

export async function openOutputTab(packet: Packet, api: typeof chrome, windowId?: number) {
  const id = crypto.randomUUID();
  await putPacket(id, packet);
  try {
    const tab = await api.tabs.create({
      url: api.runtime.getURL('src/pages/dag/output.html') + '#' + id,
      windowId,
    });
    if (tab.id !== undefined) await api.storage.session.set({ ['dagPacket:' + tab.id]: id });
  } catch (e) {
    await removePacket(id);
    throw e;
  }
  return true;
}

export async function forgetOutputTab(tabId: number, api: typeof chrome) {
  const key = 'dagPacket:' + tabId;
  const stored = await api.storage.session.get(key);
  if (stored[key]) {
    await removePacket(stored[key]);
    await api.storage.session.remove(key);
  }
}
