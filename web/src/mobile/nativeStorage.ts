import { LOCAL_USER_ID } from '../localAccount';
import { stageNativeBlobs, type BlobSource } from './nativeBlobs';

// Mirrors the local reader's durable keys into the HarmonyOS app sandbox, so a
// cleared WebView storage cannot take annotations, personal copies or the local
// library catalog with it. Keys are hashed, never used as paths.
export interface NativeStorageBridge {
  version(): number;
  read(name: string): string;
  write(name: string, value: string): boolean;
  remove(name: string): boolean;
  list(): string;
  listBlobs?(scope: string): string;
  writeBlob?(name: string, offset: number, size: number, encoded: string): boolean;
  readBlob?(name: string, offset: number, size: number): string;
}

export interface NativeStorageRecord {
  key: string;
  value: string;
}

const MAX_CHARS = 6 * 1024 * 1024;
const RECORD_VERSION = 1;

export function mirrorableStorageKey(key: string): boolean {
  // A 700-character import path can triple in UTF-8 and triple again when escaped.
  if (typeof key !== 'string' || key.length > 6600) return false;
  if (key === `${LOCAL_USER_ID}:libraries`) return true;
  const manifest = `${LOCAL_USER_ID}:manifest:`;
  if (key.startsWith(manifest)) return /^[a-zA-Z0-9_-]+$/.test(key.slice(manifest.length));
  for (const kind of ['annotations', 'document']) {
    const prefix = `codesip:${kind}:v2:${LOCAL_USER_ID}:`;
    if (!key.startsWith(prefix)) continue;
    return /^[a-zA-Z0-9_-]+:[^:/\\\u0000-\u001f]+$/.test(key.slice(prefix.length));
  }
  return false;
}

function scope(): { CodeSipStorage?: NativeStorageBridge } {
  return globalThis as unknown as { CodeSipStorage?: NativeStorageBridge };
}

export function nativeStorage(): NativeStorageBridge | undefined {
  try {
    const bridge = scope().CodeSipStorage;
    return bridge?.version() === 1 ? bridge : undefined;
  } catch {
    return undefined;
  }
}

export async function storageRecordName(key: string): Promise<string> {
  const bytes = new TextEncoder().encode(key);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') + '.json';
}

// One queue owns all native writes. A newer value for the same key replaces an
// undelivered one, so typing in the editor does not queue a write per keystroke.
const pending = new Map<string, { value: string | null; source?: BlobSource }>();
let running: Promise<void> | undefined;
let failureReported = false;

function reportFailure() {
  if (failureReported) return;
  failureReported = true;
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event('codesip:native-storage-failed'));
  } catch {
    /* A missing listener never blocks the write-through. */
  }
}

async function drain(): Promise<void> {
  const bridge = nativeStorage();
  if (!bridge) {
    pending.clear();
    return;
  }
  while (pending.size) {
    const [key, { value, source }] = pending.entries().next().value!;
    pending.delete(key);
    try {
      const name = await storageRecordName(key);
      if (pending.has(key)) continue;
      const prune = key.startsWith(`${LOCAL_USER_ID}:manifest:`) && (source || value === null)
        ? await stageNativeBlobs(bridge, name.slice(0, 64), value, source)
        : undefined;
      if (pending.has(key)) continue;
      if (value === null) {
        if (!bridge.remove(name) && bridge.read(name)) reportFailure();
        else prune?.();
      } else {
        const record = JSON.stringify({ version: RECORD_VERSION, key, value });
        if (record.length > MAX_CHARS || !bridge.write(name, record)) reportFailure();
        else prune?.();
      }
    } catch {
      reportFailure();
    }
  }
}

export async function drainNativeWrites(): Promise<void> {
  // A write can arrive between the last loop iteration and promise settlement.
  while (running || pending.size) {
    running ??= drain().finally(() => {
      running = undefined;
    });
    await running;
  }
}

export function persistNative(key: string, value: string, source?: BlobSource): void {
  if (!nativeStorage() || !mirrorableStorageKey(key)) return;
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_CHARS)
    return reportFailure();
  pending.set(key, { value, source });
  void drainNativeWrites();
}

export function forgetNative(key: string): void {
  if (!nativeStorage() || !mirrorableStorageKey(key)) return;
  pending.set(key, { value: null });
  void drainNativeWrites();
}

export async function readNativeRecords(): Promise<NativeStorageRecord[]> {
  const bridge = nativeStorage();
  if (!bridge) return [];
  let names: unknown;
  try {
    names = JSON.parse(bridge.list() || '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(names)) return [];
  const records: NativeStorageRecord[] = [];
  for (const name of names) {
    if (typeof name !== 'string' || !/^[a-f0-9]{64}\.json$/.test(name)) continue;
    try {
      const record = JSON.parse(bridge.read(name)) as {
        version?: unknown;
        key?: unknown;
        value?: unknown;
      };
      if (
        record?.version !== RECORD_VERSION ||
        typeof record.key !== 'string' ||
        !mirrorableStorageKey(record.key) ||
        typeof record.value !== 'string' ||
        !record.value.length ||
        record.value.length > MAX_CHARS ||
        (await storageRecordName(record.key)) !== name
      )
        continue;
      records.push({ key: record.key, value: record.value });
    } catch {
      /* One unreadable backup never blocks the others. */
    }
  }
  return records;
}

if (typeof window !== 'undefined')
  window.addEventListener('pagehide', () => {
    void drainNativeWrites();
  });
