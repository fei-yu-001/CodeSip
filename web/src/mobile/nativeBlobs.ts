import type { FileEntry, Manifest } from '../../../shared/types';
import { MAX_LOCAL_FILE, MAX_LOCAL_FILES, MAX_LOCAL_LIBRARY } from '../../../shared/obsidianSync';
import { base64ToBytes, bytesToBase64, FILE_CHUNK_BYTES } from './filePolicy';
import type { NativeStorageBridge } from './nativeStorage';

export interface BlobSource {
  incoming?: ReadonlyMap<string, Uint8Array>;
  get(hash: string): Promise<unknown>;
}

const validHash = (hash: string) => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash);
const validEntry = (entry: FileEntry) => validHash(entry.hash) &&
  Number.isSafeInteger(entry.size) && entry.size >= 0 && entry.size <= MAX_LOCAL_FILE;

export async function hashBytes(bytes: Uint8Array): Promise<string> {
  const buffer = bytes.buffer instanceof ArrayBuffer ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest('SHA-256', buffer as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// The queue publishes the manifest only after its files are complete. Unreferenced
// hashes can be removed once that manifest has replaced the previous generation.
export async function stageNativeBlobs(
  bridge: NativeStorageBridge, scope: string, value: string | null, source?: BlobSource,
): Promise<(() => void) | undefined> {
  if (!bridge.listBlobs || !bridge.writeBlob) return;
  const names: unknown = JSON.parse(bridge.listBlobs(scope));
  if (!Array.isArray(names)) throw new Error('无法读取原文备份目录');
  const old = new Set<string>(names.filter(validHash));
  const files: FileEntry[] = value ? (JSON.parse(value) as Manifest).files : [];
  if (!Array.isArray(files) || files.length > MAX_LOCAL_FILES) throw new Error('资料库清单无效');
  const seen = new Set<string>();
  let total = 0;
  let chunks = 0;
  for (const entry of files) {
    if (!validEntry(entry) || (total += entry.size) > MAX_LOCAL_LIBRARY)
      throw new Error('资料库文件无效');
    const { hash, size } = entry;
    if (seen.has(hash)) continue;
    seen.add(hash);
    const existing = old.delete(hash);
    let bytes = source?.incoming?.get(hash);
    if (!bytes && existing) continue;
    if (!bytes) {
      const blob = await source?.get(hash);
      if (!(blob instanceof Blob) || blob.size !== size) throw new Error('原文备份缺失');
      bytes = new Uint8Array(await blob.arrayBuffer());
    }
    if (bytes.length !== size || (await hashBytes(bytes)) !== hash) throw new Error('原文校验失败');
    for (let offset = 0; offset < Math.max(size, 1); offset += FILE_CHUNK_BYTES) {
      const encoded = bytesToBase64(bytes.subarray(offset, offset + FILE_CHUNK_BYTES));
      if (!bridge.writeBlob(`${scope}.${hash}.blob`, offset, size, encoded))
        throw new Error('原文备份写入失败');
      if (++chunks % 16 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return () => {
    for (const hash of old) {
      if (!bridge.remove(`${scope}.${hash}.blob`)) throw new Error('原文备份清理失败');
    }
  };
}

export async function readNativeBlob(
  bridge: NativeStorageBridge, scope: string, entry: FileEntry, signal?: AbortSignal,
): Promise<Blob | undefined> {
  if (!bridge.readBlob || !validEntry(entry)) return;
  const name = `${scope}.${entry.hash}.blob`;
  const bytes = new Uint8Array(entry.size);
  if (!entry.size && bridge.readBlob(name, 0, 0) !== 'empty') return;
  for (let offset = 0; offset < entry.size; offset += FILE_CHUNK_BYTES) {
    signal?.throwIfAborted();
    const chunk = base64ToBytes(bridge.readBlob(name, offset, entry.size));
    if (chunk.length !== Math.min(FILE_CHUNK_BYTES, entry.size - offset)) return;
    bytes.set(chunk, offset);
    if ((offset / FILE_CHUNK_BYTES + 1) % 8 === 0)
      await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if ((await hashBytes(bytes)) !== entry.hash) return;
  return new Blob([bytes], { type: entry.mediaType });
}
