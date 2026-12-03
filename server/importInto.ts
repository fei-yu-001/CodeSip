import type { Store } from './store';
import { readImport } from './import';
import { ApiError, cleanPath, excludedPath, MAX_FILES, MAX_LIBRARY } from './paths';

// Reference backend parity. Production requests are handled by Rust imports.rs.
export async function importInto(
  store: Store,
  user: string,
  query: Record<string, string | undefined>,
  filename: string,
  bytes: Buffer,
) {
  if (query.mode && query.mode !== 'merge') throw new ApiError(400, '导入方式无效');
  const merge = query.mode === 'merge';
  if (query.preview && !(merge && query.preview === '1'))
    throw new ApiError(400, '导入预览参数无效');
  const preview = query.preview === '1';
  const policy = query.conflicts || 'ask';
  if (
    !['ask', 'skip', 'overwrite'].includes(policy) ||
    (!merge && (query.directory || query.conflicts))
  )
    throw new ApiError(400, '导入参数无效');
  const imported = await readImport(filename, bytes, merge);
  const directory = query.directory ? cleanPath(query.directory) : '';
  if (directory && excludedPath(directory)) throw new ApiError(400, '此目录不参与导入');
  let files = imported.files.map((file) => ({
    ...file,
    path: directory ? cleanPath(directory + '/' + file.path) : file.path,
  }));
  const previous = query.libraryId ? store.manifest(user, query.libraryId) : undefined;
  const kind = query.kind || 'code';
  const name = query.name || imported.name;
  const revision = previous ? Number(query.baseRevision) : 0;
  if (previous) {
    if (previous.library.kind !== kind) throw new ApiError(400, '更新目标的项目类型不匹配');
    if (!query.baseRevision || !Number.isSafeInteger(revision) || revision < 0)
      throw new ApiError(400, '更新项目需要有效的版本号');
    if (previous.library.revision !== revision)
      throw new ApiError(409, '项目已更新，请重新检查导入内容');
  } else {
    if (!name.trim() || name.length > 100 || !['code', 'notes'].includes(kind))
      throw new ApiError(400, '请填写项目名称并选择类型');
    if (store.libraries(user).length >= 60) throw new ApiError(413, '最多保存 60 个项目或笔记库');
  }
  const existing = new Set(previous?.files.map((file) => file.path));
  const incoming = new Set(files.map((file) => file.path));
  const conflicts = files.filter((file) => existing.has(file.path)).map((file) => file.path);
  const deleted =
    !merge && imported.replace ? [...existing].filter((path) => !incoming.has(path)) : [];
  if (merge) {
    const paths = new Set([...existing, ...incoming]);
    for (const path of paths) {
      const parts = path.split('/');
      for (let index = 1; index < parts.length; index++)
        if (paths.has(parts.slice(0, index).join('/')))
          throw new ApiError(400, '目标路径中存在同名文件和文件夹，请更换导入目录');
    }
  }
  if (preview) {
    const sizes = new Map(previous?.files.map((file) => [file.path, file.size]));
    for (const file of files) sizes.set(file.path, file.bytes.length);
    const total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
    if (sizes.size > MAX_FILES || total > MAX_LIBRARY)
      throw new ApiError(413, '项目最多 4000 个文件，合计 256 MB');
    const account = store.libraries(user).reduce((sum, library) => sum + library.totalBytes, 0);
    if (account - (previous?.library.totalBytes || 0) + total > 512 * 1024 * 1024)
      throw new ApiError(413, '账号存储已达 512 MB，请删除不再需要的副本');
    return { revision, paths: files.map((file) => file.path), conflicts };
  }
  if (merge && conflicts.length && policy === 'ask')
    throw new ApiError(409, '存在同名文件，请先选择跳过或确认覆盖');
  const skipped = merge && policy === 'skip' ? conflicts.length : 0;
  if (skipped) files = files.filter((file) => !existing.has(file.path));
  const library = previous?.library || store.createLibrary(user, name, kind);
  try {
    if (files.length || deleted.length) store.put(library.id, files, deleted, revision);
  } catch (cause) {
    if (!previous) store.db.prepare('DELETE FROM libraries WHERE id=?').run(library.id);
    throw cause;
  }
  return {
    library: store.library(user, library.id),
    imported: files.length,
    skipped,
    firstPath: (files.find((file) => /(?:^|\/)readme\.md$/i.test(file.path)) || files[0])?.path,
  };
}
