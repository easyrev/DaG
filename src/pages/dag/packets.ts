import type { Packet } from './extract';
async function db() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const op = indexedDB.open('dag-export', 1);
    op.onupgradeneeded = () =>
      op.result.createObjectStore('jobs', { keyPath: 'id' }).createIndex('created', 'created');
    op.onsuccess = () => resolve(op.result);
    op.onerror = () => reject(op.error);
  });
}
export async function putPacket(id: string, packet: Packet) {
  const d = await db();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction('jobs', 'readwrite'),
        store = tx.objectStore('jobs');
      const old = store
        .index('created')
        .openKeyCursor(IDBKeyRange.upperBound(Date.now() - 86400000));
      old.onsuccess = () => {
        const c = old.result;
        if (c) {
          store.delete(c.primaryKey);
          c.continue();
        }
      };
      store.put({ id, created: Date.now(), packet });
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    d.close();
  }
}
export async function getPacket(id: string): Promise<Packet | undefined> {
  const d = await db();
  try {
    return await new Promise<Packet | undefined>((resolve, reject) => {
      const q = d.transaction('jobs').objectStore('jobs').get(id);
      q.onsuccess = () => resolve(q.result?.packet);
      q.onerror = () => reject(q.error);
    });
  } finally {
    d.close();
  }
}
export async function removePacket(id: string) {
  const d = await db();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction('jobs', 'readwrite');
      tx.objectStore('jobs').delete(id);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    d.close();
  }
}
