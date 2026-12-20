import type { FileEntry, Manifest } from '../../shared/types';
import type { LibraryListing } from './data/libraryCatalog';
import { cached } from './data/localCache';
import { cachedLibraries, fileBlob, manifestKey } from './data/libraryRepository';
import { cacheGeneration } from './data/session';
import { referenceLines } from './qiqiReferences';

export interface QiqiWorkspaceTools {
  listLibraries: (signal: AbortSignal) => Promise<string>;
  searchLibraries: (
    query: string,
    libraryId: string,
    offset: number,
    signal: AbortSignal,
  ) => Promise<string>;
  readLibraryFile: (
    libraryId: string,
    path: string,
    startLine: number,
    lineCount: number,
    signal: AbortSignal,
  ) => Promise<string>;
}

interface WorkspaceAccess {
  libraries: () => Promise<LibraryListing[] | undefined>;
  manifest: (libraryId: string) => Promise<Manifest | undefined>;
  text: (libraryId: string, entry: FileEntry, signal: AbortSignal) => Promise<string>;
  generation: () => number;
}

const maxFileBytes = 1024 * 1024;

function pageOffset(offset: number) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('目录分页位置不正确');
}

function searchTerm(query: string) {
  if (typeof query !== 'string' || query.length > 200 || !query.trim())
    throw new Error('请提供简短的搜索词');
  return query.trim().toLocaleLowerCase();
}

export function qiqiWorkspaceTools(
  userId: string,
  access?: WorkspaceAccess,
): QiqiWorkspaceTools {
  const user = { id: userId, username: '' };
  const source: WorkspaceAccess = access ?? {
    libraries: () => cachedLibraries(user),
    manifest: (libraryId) => cached<Manifest>(manifestKey(user, libraryId)),
    text: async (libraryId, entry, signal) => {
      const blob = await fileBlob(user, libraryId, entry, false, signal);
      if (blob.size > maxFileBytes) throw new Error('文件过大，请选择需要的片段');
      return blob.text();
    },
    generation: cacheGeneration,
  };
  const generation = source.generation();

  function alive(signal: AbortSignal) {
    signal.throwIfAborted();
    if (generation !== source.generation()) throw new Error('当前会话已结束');
  }

  return {
    async listLibraries(signal) {
      alive(signal);
      const libraries = (await source.libraries()) ?? [];
      alive(signal);
      return JSON.stringify({
        libraries: libraries.slice(0, 60).map((library) => ({
          id: library.id,
          name: library.name,
          kind: library.kind,
          fileCount: library.fileCount,
          revision: library.revision,
        })),
        total: libraries.length,
        note: '可调用 search_libraries 跨库检索，或用 libraryId + path 调用 read_library_file 读取文件。',
      });
    },

    async searchLibraries(query, libraryId, offset, signal) {
      const term = searchTerm(query);
      pageOffset(offset);
      alive(signal);
      const allLibraries = (await source.libraries()) ?? [];
      alive(signal);
      const scoped = libraryId.trim()
        ? allLibraries.filter((item) => item.id === libraryId.trim())
        : allLibraries;
      if (libraryId.trim() && !scoped.length)
        throw new Error('未找到指定的本地资料库，请先调用 list_libraries 确认');

      const candidates: Array<{ library: LibraryListing; entry: FileEntry }> = [];
      for (const library of scoped) {
        alive(signal);
        const manifest = await source.manifest(library.id);
        alive(signal);
        if (!manifest) continue;
        for (const entry of manifest.files) {
          if (entry.isText && entry.size <= maxFileBytes) candidates.push({ library, entry });
        }
      }

      const results: Array<{
        libraryId: string;
        libraryName: string;
        path: string;
        line: number;
        snippet: string;
      }> = [];
      const unavailable: Array<{ libraryId: string; path: string }> = [];
      let cursor = offset;
      let bytes = 0;

      while (
        cursor < candidates.length &&
        cursor < offset + 20 &&
        bytes < 2 * maxFileBytes &&
        results.length < 40
      ) {
        const { library, entry } = candidates[cursor++];
        if (entry.path.toLocaleLowerCase().includes(term)) {
          results.push({
            libraryId: library.id,
            libraryName: library.name,
            path: entry.path,
            line: 0,
            snippet: entry.path,
          });
        }
        bytes += entry.size;
        let text: string;
        try {
          text = await source.text(library.id, entry, signal);
        } catch {
          alive(signal);
          unavailable.push({ libraryId: library.id, path: entry.path });
          continue;
        }
        alive(signal);
        const lines = text.split(/\r\n|\r|\n/);
        for (let n = 0; n < lines.length && results.length < 40; n++) {
          const at = lines[n].toLocaleLowerCase().indexOf(term);
          if (at >= 0) {
            results.push({
              libraryId: library.id,
              libraryName: library.name,
              path: entry.path,
              line: n + 1,
              snippet: lines[n].slice(Math.max(0, at - 80), at + 200),
            });
          }
        }
      }

      alive(signal);
      return JSON.stringify({
        results,
        scannedFiles: cursor - offset,
        totalFiles: candidates.length,
        nextOffset: cursor < candidates.length ? cursor : null,
        unavailable,
        note: 'line=0 表示文件名命中；阅读具体内容请调用 read_library_file 核对对应行号。',
      });
    },

    async readLibraryFile(libraryId, path, startLine, lineCount, signal) {
      referenceLines('', 1, lineCount);
      if (!Number.isInteger(startLine) || startLine < 1) throw new Error('读取行号不正确');
      const targetId = libraryId.trim();
      if (!targetId) throw new Error('请先提供资料库 ID');
      alive(signal);
      const libraries = (await source.libraries()) ?? [];
      alive(signal);
      const library = libraries.find((item) => item.id === targetId);
      if (!library) throw new Error('未找到指定的本地资料库，请先调用 list_libraries');
      const manifest = await source.manifest(targetId);
      alive(signal);
      const entry = manifest?.files.find((file) => file.path === path);
      if (!entry) throw new Error('该路径不在指定资料库中');
      if (!entry.isText || entry.size > maxFileBytes)
        throw new Error('这份文件较大或不是文本，请选择其他文件');
      const text = await source.text(targetId, entry, signal);
      alive(signal);
      return JSON.stringify({
        libraryId: targetId,
        libraryName: library.name,
        path,
        sourceVersion: entry.hash,
        ...referenceLines(text, startLine, lineCount),
      });
    },
  };
}
