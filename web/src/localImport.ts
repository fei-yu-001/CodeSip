import { Unzip, UnzipInflate } from 'fflate';
import type { FileEntry, Library, LibraryKind, Manifest, User } from '../../shared/types';
import { cacheDatabase as openCache, cached } from './data/localCache';
import { hashBytes } from './mobile/nativeBlobs';
import { manifestKey } from './data/libraryRepository';
import type { LibraryListing } from './data/libraryCatalog';
import { drainNativeWrites, persistNative } from './mobile/nativeStorage';

import {
  MAX_LOCAL_ARCHIVE, MAX_LOCAL_FILE, MAX_LOCAL_LIBRARY, MAX_LOCAL_FILES,
  PACKAGE_PATH, cleanLocalPath, excludedLocalPath,
} from '../../shared/obsidianSync';
export {
  MAX_LOCAL_ARCHIVE, MAX_LOCAL_FILE, MAX_LOCAL_LIBRARY, MAX_LOCAL_FILES,
  cleanLocalPath, excludedLocalPath,
};
const MAX_ARCHIVE_ENTRIES = MAX_LOCAL_FILES + 1000;
const MAX_TEXT = 2 * 1024 * 1024;
const textExtensions =
  /\.(md|mdown|markdown|markdn|txt|log|csv|json|jsonc|yaml|yml|toml|xml|html|css|scss|js|jsx|ts|tsx|mjs|cjs|py|rs|go|java|kt|c|h|cpp|hpp|cs|swift|sql|sh|ets)$/i;
const mediaTypes: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  avif: 'image/avif', svg: 'image/svg+xml', pdf: 'application/pdf', mp4: 'video/mp4',
  webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg',
  opus: 'audio/ogg',
};

export interface LocalImportFile {
  path: string;
  bytes: Uint8Array;
  entry: FileEntry;
}
export interface LocalImportPlan {
  kind: LibraryKind;
  name: string;
  files: LocalImportFile[];
  directory?: string;
  /** Present when the ZIP was exported by the Obsidian plugin as an offline package. */
  package?: { name: string; files: number };
}
export interface LocalPackageManifest {
  format: 'codesip.offline-package';
  version: 1;
  name: string;
  generatedAt: string;
  files: { path: string; hash: string; size: number }[];
}
export interface LocalImportResult {
  library: Library;
  imported: number;
  skipped: number;
  firstPath?: string;
}

function classify(path: string, bytes: Uint8Array): Pick<FileEntry, 'isText' | 'mediaType'> {
  const extension = path.split('.').at(-1)?.toLowerCase() || '';
  const mediaType = mediaTypes[extension];
  let isText = bytes.byteLength <= MAX_TEXT && !bytes.includes(0);
  if (isText) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      isText = false;
    }
  }
  return {
    isText,
    mediaType: mediaType || (isText ? 'text/plain; charset=utf-8' : 'application/octet-stream'),
  };
}

export async function describeLocalFile(path: string, bytes: Uint8Array): Promise<LocalImportFile> {
  if (bytes.byteLength > MAX_LOCAL_FILE) throw new Error('单个文件不得超过 8 MB');
  const hash = await hashBytes(bytes);
  return { path, bytes, entry: { path, hash, size: bytes.byteLength, ...classify(path, bytes) } };
}

async function archiveFiles(bytes: Uint8Array, preserveRoot: boolean): Promise<Array<{ path: string; bytes: Uint8Array }>> {
  if (bytes.byteLength > MAX_LOCAL_ARCHIVE) throw new Error('ZIP 不得超过 24 MB');
  let count = 0;
  let total = 0;
  let included = 0;
  let failure: Error | undefined;
  const names = new Set<string>();
  const files: Array<{ path: string; bytes: Uint8Array }> = [];
  const unzip = new Unzip((file) => {
    if (failure) return;
    try {
      if (++count > MAX_ARCHIVE_ENTRIES) throw new Error('ZIP 内文件数量过多');
      const directory = file.name.endsWith('/');
      const name = cleanLocalPath(directory ? file.name.slice(0, -1) : file.name);
      if (directory || excludedLocalPath(name)) return;
      if (names.has(name)) throw new Error('ZIP 存在重复文件路径');
      names.add(name);
      if (name !== PACKAGE_PATH) included++;
      if (included > MAX_LOCAL_FILES)
        throw new Error('解压后大小超限：单文件 8 MB，资料库 64 MB，最多 4000 个文件');
      if (file.originalSize !== undefined && file.originalSize > MAX_LOCAL_FILE)
        throw new Error('解压后大小超限：单文件 8 MB，资料库 64 MB，最多 4000 个文件');
      const chunks: Uint8Array[] = [];
      let fileSize = 0;
      file.ondata = (error, chunk, final) => {
        if (error) {
          failure = new Error('ZIP 文件无效或不完整');
          return;
        }
        fileSize += chunk.byteLength;
        if (name !== PACKAGE_PATH) total += chunk.byteLength;
        if (fileSize > MAX_LOCAL_FILE || total > MAX_LOCAL_LIBRARY) {
          failure = new Error('解压后大小超限：单文件 8 MB，资料库 64 MB，最多 4000 个文件');
          file.terminate();
          return;
        }
        chunks.push(chunk.slice());
        if (final) {
          if (file.originalSize !== undefined && fileSize !== file.originalSize) {
            failure = new Error('ZIP 文件无效或不完整');
            return;
          }
          const output = new Uint8Array(fileSize);
          let offset = 0;
          for (const part of chunks) {
            output.set(part, offset);
            offset += part.byteLength;
          }
          files.push({ path: name, bytes: output });
        }
      };
      file.start();
    } catch (error) {
      failure = error instanceof Error ? error : new Error('ZIP 文件无效或不完整');
    }
  });
  unzip.register(UnzipInflate);
  try {
    // fflate recursively consumes adjacent entries within a single push.
    for (let start = 0; start < bytes.length && !failure; start += 8192) {
      const end = Math.min(start + 8192, bytes.length);
      unzip.push(bytes.subarray(start, end), end === bytes.length);
    }
  } catch {
    throw failure || new Error('ZIP 文件无效或不完整');
  }
  if (failure) throw failure;
  if (files.length !== names.size) throw new Error('ZIP 文件无效或不完整');
  if (!preserveRoot && files.length && !names.has(PACKAGE_PATH)) {
    const prefix = `${files[0].path.split('/')[0]}/`;
    if (files.every((file) => file.path.startsWith(prefix)))
      return files.map((file) => ({ ...file, path: file.path.slice(prefix.length) }));
  }
  return files;
}

function readPackage(
  files: Array<{ path: string; bytes: Uint8Array }>,
): LocalPackageManifest | undefined {
  const entry = files.find((file) => file.path === PACKAGE_PATH);
  if (!entry) return;
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(entry.bytes));
  } catch {
    throw new Error('离线包清单无法读取');
  }
  const manifest = value as LocalPackageManifest;
  if (manifest?.format !== 'codesip.offline-package' || manifest.version !== 1)
    throw new Error('不支持的离线包版本');
  if (
    typeof manifest.name !== 'string' ||
    !manifest.name.trim() ||
    manifest.name.length > 100 ||
    !Array.isArray(manifest.files) ||
    manifest.files.length > MAX_LOCAL_FILES
  )
    throw new Error('离线包清单无效');
  for (const file of manifest.files) {
    if (
      typeof file?.path !== 'string' ||
      typeof file.hash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(file.hash) ||
      !Number.isSafeInteger(file.size) ||
      file.size < 0
    )
      throw new Error('离线包清单无效');
    file.path = cleanLocalPath(file.path);
  }
  if (manifest.files.length !== new Set(manifest.files.map((file) => file.path)).size)
    throw new Error('离线包清单存在重复文件');
  return manifest;
}
export async function prepareLocalImport(
  filename: string,
  input: Uint8Array,
  kind: LibraryKind,
  directory = '',
  preserveRoot = false,
): Promise<LocalImportPlan> {
  const lower = filename.toLowerCase();
  let name: string;
  let files: Array<{ path: string; bytes: Uint8Array }>;
  let offlinePackage: LocalPackageManifest | undefined;
  if (lower.endsWith('.zip')) {
    files = await archiveFiles(input, preserveRoot);
    offlinePackage = readPackage(files);
    if (offlinePackage) {
      const listed = new Set(offlinePackage.files.map((file) => file.path));
      files = files.filter((file) => file.path !== PACKAGE_PATH);
      if (files.length !== listed.size || files.some((file) => !listed.has(file.path)))
        throw new Error('离线包内容与清单不一致');
    }
    if (!files.length) throw new Error('ZIP 中没有可阅读的文件');
    name = offlinePackage?.name.trim() || filename.slice(0, -4);
  } else {
    const allowed = kind === 'notes' ? /\.(md|mdown|markdown|markdn|txt)$/i.test(filename) : textExtensions.test(filename);
    if (!allowed) throw new Error(kind === 'notes' ? '请选择 Markdown、文本或 ZIP 文件' : '请选择源码、文本或 ZIP 文件');
    if (input.byteLength > MAX_TEXT) throw new Error('文本文件不得超过 2 MB');
    if (input.includes(0)) throw new Error('文件需要 UTF-8 文本编码');
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(input);
    } catch {
      throw new Error('文件需要 UTF-8 文本编码');
    }
    const path = cleanLocalPath(filename);
    if (path.includes('/') || excludedLocalPath(path)) throw new Error('文件名无效');
    files = [{ path, bytes: input }];
    name = path.replace(/\.[^/.]+$/, '');
  }
  const prefix = directory ? cleanLocalPath(directory) + '/' : '';
  if (directory && excludedLocalPath(directory)) throw new Error('此目录不参与导入');
  const planned = await Promise.all(
    files.map(({ path, bytes }) => describeLocalFile(cleanLocalPath(prefix + path), bytes)),
  );
  if (offlinePackage) {
    const expected = new Map(offlinePackage.files.map((file) => [file.path, file]));
    for (const file of planned) {
      const listed = expected.get(file.path.slice(prefix.length));
      if (!listed || listed.hash !== file.entry.hash || listed.size !== file.entry.size)
        throw new Error('离线包校验失败，请重新导出');
    }
  }
  if (planned.length > MAX_LOCAL_FILES || planned.reduce((sum, file) => sum + file.entry.size, 0) > MAX_LOCAL_LIBRARY)
    throw new Error('解压后大小超限：单文件 8 MB，资料库 64 MB，最多 4000 个文件');
  return {
    kind,
    name,
    files: planned,
    ...(prefix ? { directory: prefix.slice(0, -1) } : {}),
    ...(offlinePackage ? { package: { name: offlinePackage.name, files: offlinePackage.files.length } } : {}),
  };
}

// Incremental pulls supply the paths whose verified bytes already exist locally.
export function mirrorRemovals(plan: LocalImportPlan, current: Manifest, reused?: ReadonlySet<string>) {
  const prefix = plan.directory ? cleanLocalPath(plan.directory) + '/' : '';
  const incoming = new Set(plan.files.map((file) => file.path));
  return current.files.filter(({ path }) =>
    path.startsWith(prefix) && !incoming.has(path) && !reused?.has(path),
  );
}

export function localImportConflicts(plan: LocalImportPlan, current?: Manifest, mirror = false): string[] {
  const paths = new Set(plan.files.map((file) => file.path));
  const existing = new Set(current?.files.map((file) => file.path) || []);
  if (mirror && current)
    for (const file of mirrorRemovals(plan, current)) existing.delete(file.path);
  const all = new Set([...paths, ...existing]);
  for (const path of all) {
    for (const match of path.matchAll(/\//g)) {
      if (all.has(path.slice(0, match.index!))) throw new Error('目标路径中存在同名文件和文件夹，请更换导入目录');
    }
  }
  return plan.files.filter((file) => existing.has(file.path)).map((file) => file.path);
}

export async function commitLocalImport(
  user: User,
  plan: LocalImportPlan,
  options: {
    libraryId?: string;
    expectedRevision?: number;
    conflicts: 'ask' | 'skip' | 'overwrite';
    /** Remove local files that are no longer in the package; keep their notes. */
    mirror?: boolean;
    reused?: ReadonlySet<string>;
  },
): Promise<LocalImportResult> {
  if (plan.kind !== 'code' && plan.kind !== 'notes') throw new Error('资料库类型无效');
  const libraryName = plan.name.trim();
  if (!libraryName || libraryName.length > 100 || /[\u0000-\u001f\u007f]/.test(libraryName))
    throw new Error('资料库名称无效');
  const database = await openCache();
  const newId = crypto.randomUUID();
  const now = new Date().toISOString();
  const created: Library = {
    id: newId, name: libraryName, kind: plan.kind, revision: 1, updatedAt: now,
    fileCount: 0, totalBytes: 0,
  };
  return new Promise((resolve, reject) => {
    const tx = database.transaction('cache', 'readwrite');
    const store = tx.objectStore('cache');
    const listRequest = store.get(`${user.id}:libraries`);
    const manifestRequest = options.libraryId ? store.get(manifestKey(user, options.libraryId)) : undefined;
    let listReady = false;
    let manifestReady = !manifestRequest;
    let libraries: Library[] = [];
    let current: Manifest | undefined;
    let result: LocalImportResult | undefined;
    let mirrored: { manifest: Manifest; libraries: LibraryListing[]; incoming: LocalImportFile[] } | undefined;
    let failed = false;
    const fail = (error: Error) => {
      if (failed) return;
      failed = true;
      try { tx.abort(); } catch { reject(error); }
      reject(error);
    };
    const commit = () => {
      if (!listReady || !manifestReady || failed) return;
      try {
        if (options.libraryId && (!current || current.library.id !== options.libraryId || current.library.kind !== plan.kind))
          throw new Error('本机项目已变化，请重新选择目标');
        if (current && current.library.revision !== options.expectedRevision)
          throw new Error('项目已更新，请重新检查导入内容');
        const previous = current?.files || [];
        const dropped = new Set(options.mirror && current ? mirrorRemovals(plan, current, options.reused) : []);
        const kept = previous.filter((file) => !dropped.has(file));
        const existing = new Set(kept.map((file) => file.path));
        const conflicts = localImportConflicts(plan, current && { ...current, files: kept });
        if (conflicts.length && options.conflicts === 'ask')
          throw new Error('存在同名文件，请先选择跳过或确认覆盖');
        const incoming = options.mirror
          ? plan.files
          : options.conflicts === 'skip'
            ? plan.files.filter((file) => !existing.has(file.path))
            : plan.files;
        const merged = new Map(kept.map((file) => [file.path, file]));
        for (const file of incoming) merged.set(file.path, file.entry);
        const entries = [...merged.values()].sort((a, b) => a.path.localeCompare(b.path));
        const totalBytes = entries.reduce((sum, entry) => sum + entry.size, 0);
        if (entries.length > MAX_LOCAL_FILES || totalBytes > MAX_LOCAL_LIBRARY)
          throw new Error('项目超出本机空间限制：最多 64 MB / 4000 个文件');
        const updated = incoming.length > 0 || dropped.size > 0;
        const library: Library = current
          ? {
              ...current.library,
              revision: current.library.revision + (updated ? 1 : 0),
              updatedAt: updated ? now : current.library.updatedAt,
              fileCount: entries.length,
              totalBytes,
            }
          : { ...created, fileCount: entries.length, totalBytes: incoming.reduce((sum, file) => sum + file.entry.size, 0) };
        const manifest: Manifest = { library, files: entries };
        for (const file of incoming) {
          const blobBytes = new Uint8Array(file.bytes);
          store.put(new Blob([blobBytes.buffer as ArrayBuffer], { type: file.entry.mediaType }), `${user.id}:blob:${library.id}:${file.entry.hash}`);
        }
        if (current && (options.mirror || conflicts.length)) {
          // Drop only the bytes that no remaining file references.
          const keep = new Set(entries.map((file) => `${user.id}:blob:${library.id}:${file.hash}`));
          const prefix = `${user.id}:blob:${library.id}:`;
          const keys = store.getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff'));
          keys.onsuccess = () => {
            for (const key of keys.result)
              if (!keep.has(String(key))) store.delete(key);
          };
        }
        store.put(manifest, manifestKey(user, library.id));
        const next = [...libraries.filter((item) => item.id !== library.id), { ...library, localOnly: true as const }];
        store.put(next, `${user.id}:libraries`);
        const firstPath = incoming.find((file) => file.path.split('/').at(-1)?.toLowerCase() === 'readme.md')?.path || incoming[0]?.path;
        result = { library, imported: incoming.length, skipped: plan.files.length - incoming.length, firstPath };
        mirrored = { manifest, libraries: next, incoming };
      } catch (error) {
        fail(error instanceof Error ? error : new Error('本机导入失败'));
      }
    };
    listRequest.onsuccess = () => {
      libraries = Array.isArray(listRequest.result) ? listRequest.result : [];
      listReady = true;
      commit();
    };
    listRequest.onerror = () => fail(new Error('无法读取本机资料库'));
    if (manifestRequest) {
      manifestRequest.onsuccess = () => {
        current = manifestRequest.result;
        manifestReady = true;
        commit();
      };
      manifestRequest.onerror = () => fail(new Error('无法读取本机项目目录'));
    }
    tx.oncomplete = () => {
      if (!result) {
        reject(new Error('本机导入未完成'));
        return;
      }
      if (mirrored) {
        const id = mirrored.manifest.library.id;
        persistNative(
          manifestKey(user, id),
          JSON.stringify(mirrored.manifest),
          {
            incoming: new Map(mirrored.incoming.map((file) => [file.entry.hash, file.bytes])),
            get: (hash) => cached(`${user.id}:blob:${id}:${hash}`),
          },
        );
        persistNative(`${user.id}:libraries`, JSON.stringify(mirrored.libraries));
      }
      const completed = result;
      void drainNativeWrites().then(() => resolve(completed), reject);
    };
    tx.onerror = () => reject(tx.error || new Error('本机空间不足，导入未完成'));
    tx.onabort = () => reject(tx.error || new Error('本机空间不足，导入未完成'));
  });
}

