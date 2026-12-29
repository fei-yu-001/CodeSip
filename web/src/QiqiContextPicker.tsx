import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronRight,
  Code2,
  FileCode2,
  FileText,
  Folder,
  Library,
  Search,
  X,
} from 'lucide-react';
import type { FileEntry, Manifest } from '../../shared/types';
import type { LibraryListing } from './data/libraryCatalog';
import { cached } from './data/localCache';
import { cachedLibraries, manifestKey } from './data/libraryRepository';
import type { QiqiContext } from './qiqiChat';
import { useLiveAnnouncer } from '../../shared/ui/LiveAnnouncer';

const NOTE_EXT_RE = /\.(md|mdown|markdown|markdn)$/i;

function splitPath(filePath: string): { name: string; dir: string } {
  const idx = filePath.lastIndexOf('/');
  if (idx === -1) return { name: filePath, dir: '' };
  return { name: filePath.slice(idx + 1), dir: `${filePath.slice(0, idx)}/` };
}

interface Props {
  userId: string;
  preferredLibraryId?: string;
  currentContext?: QiqiContext;
  onSelect: (context: QiqiContext) => void;
  close: () => void;
}

export default function QiqiContextPicker({
  userId,
  preferredLibraryId,
  currentContext,
  onSelect,
  close,
}: Props) {
  const { announce } = useLiveAnnouncer();
  const [libraries, setLibraries] = useState<LibraryListing[]>([]);
  const [selectedLibId, setSelectedLibId] = useState<string>(preferredLibraryId || '');
  const [manifest, setManifest] = useState<Manifest>();
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const announcedStatusRef = useRef('');

  useEffect(() => {
    let active = true;
    const user = { id: userId, username: '' };
    setLoading(true);
    void cachedLibraries(user)
      .then((list) => {
        if (!active) return;
        const libs = list || [];
        setLibraries(libs);
        setSelectedLibId((prev) => {
          if (prev && libs.some((item) => item.id === prev)) return prev;
          if (preferredLibraryId && libs.some((item) => item.id === preferredLibraryId))
            return preferredLibraryId;
          return libs[0]?.id || '';
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [userId, preferredLibraryId]);

  useEffect(() => {
    if (!selectedLibId) {
      setManifest(undefined);
      return;
    }
    let active = true;
    const user = { id: userId, username: '' };
    void cached<Manifest>(manifestKey(user, selectedLibId)).then((loaded) => {
      if (active) setManifest(loaded);
    });
    return () => {
      active = false;
    };
  }, [userId, selectedLibId]);

  const activeLib = libraries.find((item) => item.id === selectedLibId);

  const textFiles = useMemo(
    () => (manifest?.files || []).filter((entry) => entry.isText),
    [manifest],
  );

  const folders = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of textFiles) {
      const parts = entry.path.split('/');
      for (let i = 1; i < parts.length; i++) {
        const folder = parts.slice(0, i).join('/');
        counts.set(folder, (counts.get(folder) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [textFiles]);

  const needle = query.trim().toLocaleLowerCase();
  const showLibraryCard =
    !needle || (activeLib?.name.toLocaleLowerCase().includes(needle) ?? false);
  const visibleFolders = useMemo(
    () =>
      needle
        ? folders.filter(([path]) => path.toLocaleLowerCase().includes(needle))
        : folders,
    [folders, needle],
  );
  const visibleFiles = useMemo(
    () =>
      (needle
        ? textFiles.filter((entry) => entry.path.toLocaleLowerCase().includes(needle))
        : textFiles
      ).slice(0, 120),
    [textFiles, needle],
  );

  const isLoadingLibraries = loading && !libraries.length;
  const isNoCachedLibraries = !loading && !activeLib;
  const isNoMatches =
    !loading &&
    !!activeLib &&
    !showLibraryCard &&
    visibleFolders.length === 0 &&
    visibleFiles.length === 0;

  useEffect(() => {
    const nextStatus = isLoadingLibraries
      ? '正在读取本地资料库…'
      : isNoCachedLibraries
        ? '暂无已缓存的本地资料库，请先在首页打开一次。'
        : isNoMatches
          ? '没有匹配的文件或文件夹'
          : '';
    if (nextStatus && nextStatus !== announcedStatusRef.current) {
      announce(nextStatus, 'polite');
    }
    announcedStatusRef.current = nextStatus;
  }, [isLoadingLibraries, isNoCachedLibraries, isNoMatches, announce]);

  const isLibrarySelected =
    !!activeLib &&
    currentContext?.scope === 'library' &&
    currentContext.identity.libraryId === activeLib.id;

  const isFolderSelected = (folder: string) =>
    !!activeLib &&
    currentContext?.scope === 'folder' &&
    currentContext.identity.libraryId === activeLib.id &&
    currentContext.identity.path === folder;

  const isFileSelected = (filePath: string) =>
    !!activeLib &&
    currentContext?.scope !== 'folder' &&
    currentContext?.scope !== 'library' &&
    currentContext?.identity.libraryId === activeLib.id &&
    currentContext.identity.path === filePath;

  const selectLibrary = () => {
    if (!activeLib) return;
    const summary = textFiles
      .slice(0, 40)
      .map((entry) => entry.path)
      .join('\n');
    onSelect({
      identity: { userId, libraryId: activeLib.id, path: '' },
      scope: 'library',
      libraryName: activeLib.name,
      editable: activeLib.kind === 'notes',
      line: 1,
      snippet: summary,
    });
  };

  const selectFolder = (folder: string) => {
    if (!activeLib) return;
    const prefix = `${folder}/`;
    const summary = textFiles
      .filter((entry) => entry.path.startsWith(prefix))
      .slice(0, 40)
      .map((entry) => entry.path)
      .join('\n');
    onSelect({
      identity: { userId, libraryId: activeLib.id, path: folder },
      scope: 'folder',
      libraryName: activeLib.name,
      editable: activeLib.kind === 'notes',
      line: 1,
      snippet: summary,
    });
  };

  const selectFile = (entry: FileEntry) => {
    if (!activeLib) return;
    onSelect({
      identity: { userId, libraryId: activeLib.id, path: entry.path },
      scope: 'file',
      libraryName: activeLib.name,
      sourceHash: entry.hash,
      editable: activeLib.kind === 'notes' && NOTE_EXT_RE.test(entry.path),
      line: 1,
      snippet: '',
    });
  };

  return (
    <div className="qiqi-picker" role="region" aria-label="选择阅读范围">
      <div className="qiqi-picker-head">
        <strong>选择阅读范围</strong>
        <button
          type="button"
          className="qiqi-picker-close"
          aria-label="关闭范围选择"
          onClick={close}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="qiqi-picker-search">
        <Search size={14} aria-hidden="true" />
        <input
          type="search"
          aria-label="搜索文件或文件夹"
          placeholder="搜索文件或文件夹…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {query && (
          <button
            type="button"
            className="qiqi-picker-clear"
            aria-label="清空搜索"
            onClick={() => setQuery('')}
          >
            <X size={13} aria-hidden="true" />
          </button>
        )}
      </div>

      {libraries.length > 0 && (
        <div className="qiqi-picker-libs" role="tablist" aria-label="资料库列表">
          {libraries.map((lib) => (
            <button
              key={lib.id}
              type="button"
              role="tab"
              aria-selected={lib.id === selectedLibId}
              className={`qiqi-picker-lib-pill${lib.id === selectedLibId ? ' active' : ''}`}
              onClick={() => setSelectedLibId(lib.id)}
            >
              {lib.kind === 'code' ? (
                <Code2 size={13} aria-hidden="true" />
              ) : (
                <BookOpen size={13} aria-hidden="true" />
              )}
              <span>{lib.name}</span>
            </button>
          ))}
        </div>
      )}

      <div className="qiqi-picker-list">
        {loading && !libraries.length ? (
          <p className="qiqi-picker-empty">正在读取本地资料库…</p>
        ) : !activeLib ? (
          <p className="qiqi-picker-empty">暂无已缓存的本地资料库，请先在首页打开一次。</p>
        ) : (
          <>
            {showLibraryCard && (
              <button
                type="button"
                className={`qiqi-picker-row qiqi-picker-library-card${isLibrarySelected ? ' is-selected' : ''}`}
                onClick={selectLibrary}
              >
                <span className="qiqi-picker-icon is-library" aria-hidden="true">
                  <Library size={16} />
                </span>
                <span className="qiqi-picker-meta">
                  <span className="qiqi-picker-name">{activeLib.name}</span>
                </span>
                <span className="qiqi-picker-count">{textFiles.length}</span>
                {isLibrarySelected ? (
                  <Check size={16} className="qiqi-picker-check" aria-hidden="true" />
                ) : (
                  <ChevronRight size={15} className="qiqi-picker-arrow" aria-hidden="true" />
                )}
              </button>
            )}

            {visibleFolders.length > 0 && (
              <div className="qiqi-picker-section">
                {visibleFolders.map(([folder, count]) => {
                  const selected = isFolderSelected(folder);
                  return (
                    <button
                      key={`dir:${folder}`}
                      type="button"
                      className={`qiqi-picker-row${selected ? ' is-selected' : ''}`}
                      onClick={() => selectFolder(folder)}
                    >
                      <span className="qiqi-picker-icon is-folder" aria-hidden="true">
                        <Folder size={15} />
                      </span>
                      <span className="qiqi-picker-meta">
                        <span className="qiqi-picker-name">{folder}/</span>
                      </span>
                      <span className="qiqi-picker-count">{count}</span>
                      {selected && (
                        <Check size={15} className="qiqi-picker-check" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {visibleFiles.length > 0 && (
              <div className="qiqi-picker-section">
                {visibleFiles.map((entry) => {
                  const selected = isFileSelected(entry.path);
                  const { name, dir } = splitPath(entry.path);
                  const isNote = NOTE_EXT_RE.test(entry.path);
                  return (
                    <button
                      key={`file:${entry.path}`}
                      type="button"
                      className={`qiqi-picker-row${selected ? ' is-selected' : ''}`}
                      onClick={() => selectFile(entry)}
                    >
                      <span className="qiqi-picker-icon is-file" aria-hidden="true">
                        {isNote ? <FileText size={15} /> : <FileCode2 size={15} />}
                      </span>
                      <span className="qiqi-picker-meta">
                        <span className="qiqi-picker-name">{name}</span>
                        {dir && <span className="qiqi-picker-sub">{dir}</span>}
                      </span>
                      {selected && (
                        <Check size={15} className="qiqi-picker-check" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {!showLibraryCard && visibleFolders.length === 0 && visibleFiles.length === 0 && (
              <p className="qiqi-picker-empty">没有匹配的文件或文件夹</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
