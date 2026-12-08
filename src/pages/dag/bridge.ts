import type { FolderChange } from './folders';
import type { FolderData } from './folder-types';
import { mirrorBucketKeys, type BucketRead } from './buckets';
import { request } from './runtime';
export { request };
export function pageCopies(key: string) {
  return Object.fromEntries(mirrorBucketKeys(key).map((k) => [k, localStorage.getItem(k)]));
}
export async function folderRequest(key: string, change?: FolderChange): Promise<FolderData> {
  const read = await request<BucketRead>('folders', { key, change });
  if ('needsMirror' in read) return request('folders', { key, change, mirror: pageCopies(key) });
  return read;
}
