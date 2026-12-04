import type { FileEntry, Manifest } from '../../shared/types';
import type { QiqiContext } from './qiqiChat';
import { cached } from './data/localCache';
import { fileBlob, manifestKey } from './data/libraryRepository';
import { cacheGeneration } from './data/session';
import { referenceLines } from './qiqiReferences';

export interface QiqiProjectTools {
  listFiles: (query: string, offset: number, signal: AbortSignal) => Promise<string>;
  search: (query: string, offset: number, signal: AbortSignal) => Promise<string>;
  readFile: (
    path: string,
    startLine: number,
    lineCount: number,
    signal: AbortSignal,
  ) => Promise<string>;
}
interface ProjectAccess {
  manifest: () => Promise<Manifest | undefined>;
  text: (entry: FileEntry, signal: AbortSignal) => Promise<string>;
  generation: () => number;
}
const maxFileBytes = 1024 * 1024;
function pageOffset(offset: number) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('目录分页位置不正确');
}
function searchTerm(query: string, allowEmpty = false) {
  if (typeof query !== 'string' || query.length > 200 || (!allowEmpty && !query.trim()))
    throw new Error('请提供简短的搜索词');
  return query.trim().toLocaleLowerCase();
}

// A run is tied to the reader's account, project and manifest revision. Paths
// supplied by the model can only select exact entries from that snapshot.
// No workspace scanning, background indexing, shell or imported code execution.
export function qiqiProjectTools(context: QiqiContext, access?: ProjectAccess): QiqiProjectTools {
  const { identity, sourceHash } = context;
  const user = { id: identity.userId, username: '' };
  const source: ProjectAccess = access ?? {
    manifest: () => cached<Manifest>(manifestKey(user, identity.libraryId)),
    text: async (entry, signal) => {
      if (context.editable && entry.path === identity.path) {
        const { documentStore } = await import('./documentStore');
        const state = documentStore(identity).getSnapshot();
        const copy = state.draft?.content ?? state.copy?.content;
        if (copy !== undefined) return copy;
      }
      const blob = await fileBlob(user, identity.libraryId, entry, true, signal);
      if (blob.size > maxFileBytes) throw new Error('文件过大，请选择需要的片段');
      return blob.text();
    },
    generation: cacheGeneration,
  };
  const generation = source.generation();
  let revision: number | undefined;
  function alive(signal: AbortSignal) {
    signal.throwIfAborted();
    if (generation !== source.generation()) throw new Error('当前会话已结束');
  }
  async function directory(signal: AbortSignal) {
    alive(signal);
    if (!/^[a-f0-9]{64}$/.test(sourceHash || '')) throw new Error('请先打开要阅读的文件');
    const manifest = await source.manifest();
    alive(signal);
    if (
      !manifest ||
      manifest.library.id !== identity.libraryId ||
      manifest.files.find((file) => file.path === identity.path)?.hash !== sourceHash ||
      (revision !== undefined && manifest.library.revision !== revision)
    )
      throw new Error('原文版本已变化或项目已移除，请重新打开文件后提问');
    revision = manifest.library.revision;
    return manifest;
  }
  async function read(entry: FileEntry, signal: AbortSignal) {
    if (!entry.isText || entry.size > maxFileBytes)
      throw new Error('这份文件较大或不是文本，请选择需要的片段');
    alive(signal);
    const text = await source.text(entry, signal);
    await directory(signal);
    return text;
  }
  return {
    async listFiles(query, offset, signal) {
      const term = searchTerm(query, true);
      pageOffset(offset);
      const manifest = await directory(signal);
      const files = manifest.files.filter((file) => file.path.toLocaleLowerCase().includes(term));
      const selected: Array<{ path: string; size: number; isText: boolean }> = [];
      let cursor = offset,
        size = 0;
      while (cursor < files.length && selected.length < 80 && size < 12000) {
        const { path, isText, size: bytes } = files[cursor++];
        size += path.length + 60;
        selected.push({ path, size: bytes, isText });
      }
      return JSON.stringify({
        project: manifest.library.name,
        totalFiles: files.length,
        files: selected,
        nextOffset: cursor < files.length ? cursor : null,
      });
    },
    async readFile(path, startLine, lineCount, signal) {
      // Validate ranges before loading a file.
      referenceLines('', 1, lineCount);
      if (!Number.isInteger(startLine) || startLine < 1) throw new Error('读取行号不正确');
      const manifest = await directory(signal);
      const entry = manifest.files.find((file) => file.path === path);
      if (!entry) throw new Error('该路径不在当前项目中，请先查阅项目目录');
      return JSON.stringify({
        path,
        sourceVersion: entry.hash,
        edition: context.editable && path === identity.path ? '当前编辑版（如有）' : '原文',
        ...referenceLines(await read(entry, signal), startLine, lineCount),
      });
    },
    async search(query, offset, signal) {
      const term = searchTerm(query);
      pageOffset(offset);
      const manifest = await directory(signal);
      const files = manifest.files.filter((file) => file.isText && file.size <= maxFileBytes);
      const results: Array<{ path: string; line: number; snippet: string }> = [];
      const unavailable: string[] = [];
      let cursor = offset,
        bytes = 0;
      // Paging bounds network, memory and CPU on phones. It runs only on a model
      // tool request, reuses the normal offline cache, and reports incomplete scans.
      while (
        cursor < files.length &&
        cursor < offset + 24 &&
        bytes < 2 * maxFileBytes &&
        results.length < 40
      ) {
        const entry = files[cursor++];
        bytes += entry.size;
        let text: string;
        try {
          text = await read(entry, signal);
        } catch {
          await directory(signal); // Logout, removal or revision change must not become a partial success.
          unavailable.push(entry.path);
          continue;
        }
        const lines = text.split(/\r\n|\r|\n/);
        for (let n = 0; n < lines.length && results.length < 40; n++) {
          const at = lines[n].toLocaleLowerCase().indexOf(term);
          if (at >= 0)
            results.push({
              path: entry.path,
              line: n + 1,
              snippet: lines[n].slice(Math.max(0, at - 80), at + 200),
            });
        }
      }
      await directory(signal);
      return JSON.stringify({
        results,
        scannedFiles: cursor - offset,
        totalFiles: files.length,
        nextOffset: cursor < files.length ? cursor : null,
        unavailable,
        note: '搜索结果是定位线索；请按行读取相关文件核对上下文。每页最多返回40处匹配。',
      });
    },
  };
}
