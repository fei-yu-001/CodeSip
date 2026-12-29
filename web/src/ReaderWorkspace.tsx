import { storeEdition } from './edition';
import ReaderMedia from './ReaderMedia';
import { readerMediaType } from './mediaFiles';
import { ReaderLoading } from './LoadingView';
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, CloudOff, File, FileInput, LoaderCircle, X } from 'lucide-react';
import type { FileEntry, LibraryKind, Manifest, User } from '../../shared/types';
import { fileBlob } from './data/libraryRepository';
import { isLocalUser } from './localAccount';
import { documentStore } from './documentStore';
import { annotationStore } from './annotationSync';
import { readerKey, type ReaderIdentity } from './readerIdentity';
import { HttpError } from './data/http';
import type { OutlineItem, ReaderTheme } from './readerState';
import './reader-workspace.css';

const CodeReader = lazy(() => import('./CodeReader'));
const MarkdownReader = lazy(() => import('./MarkdownReader'));
interface OpenDocument {
  key: string;
  path: string;
  manifest: Manifest;
}
interface WorkspaceProps {
  user: User;
  manifest?: Manifest;
  projectError?: string;
  retryProject: () => void;
  reimport: () => void;
  libraryKind: LibraryKind;
  deletedLibraryId?: string;
  deletedFile?: { libraryId: string; path: string };
  libraryId?: string;
  path?: string;
  line?: number;
  heading?: string;
  jump: number;
  theme: ReaderTheme;
  setTheme: (theme: ReaderTheme) => void;
  wrap: boolean;
  offline: boolean;
  navigate: (
    kind: LibraryKind,
    id?: string,
    path?: string,
    line?: number,
    heading?: string,
  ) => void;
  notify: (message: string) => void;
  onOutline: (items: OutlineItem[]) => void;
  handleError: (error: unknown) => void;
  connect: () => void;
}
const documentKey = (id: string, path: string) => JSON.stringify([id, path]);

const ReaderWorkspace = memo(function ReaderWorkspace(props: WorkspaceProps) {
  const { manifest, libraryId, path, navigate } = props;
  const [documents, setDocuments] = useState<OpenDocument[]>([]);
  const activeKey = libraryId && path ? documentKey(libraryId, path) : '';
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.deletedLibraryId)
      setDocuments((items) =>
        items.filter((item) => item.manifest.library.id !== props.deletedLibraryId),
      );
  }, [props.deletedLibraryId]);
  useEffect(() => {
    if (!manifest || manifest.library.id !== libraryId) return;
    setDocuments((previous) => {
      let changed = false;
      const next = previous.map((item) => {
        if (item.manifest.library.id === libraryId && item.manifest !== manifest) {
          changed = true;
          return { ...item, manifest };
        }
        return item;
      });
      if (
        path &&
        manifest.files.some((file) => file.path === path) &&
        !next.some((item) => item.key === activeKey)
      ) {
        changed = true;
        next.push({ key: activeKey, path, manifest });
      }
      return changed ? next : previous;
    });
  }, [manifest, libraryId, path, activeKey]);
  const handledDeletion = useRef<WorkspaceProps['deletedFile']>(undefined);
  useEffect(() => {
    const target = props.deletedFile;
    if (!target || target === handledDeletion.current) return;
    handledDeletion.current = target;
    const removedKey = documentKey(target.libraryId, target.path);
    const remaining = documents.filter((item) => item.key !== removedKey);
    setDocuments((items) => items.filter((item) => item.key !== removedKey));
    if (activeKey === removedKey) {
      const next =
        remaining.find((item) => item.manifest.library.id === target.libraryId) || remaining.at(-1);
      if (next) navigate(next.manifest.library.kind, next.manifest.library.id, next.path);
      else if (manifest?.library.id === target.libraryId)
        navigate(manifest.library.kind, target.libraryId, manifest.files[0]?.path);
    }
  }, [props.deletedFile, documents, activeKey, manifest, navigate]);
  useEffect(() => {
    tabsRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeKey, documents.length]);
  const select = (item: OpenDocument) =>
    navigate(item.manifest.library.kind, item.manifest.library.id, item.path);
  const close = (item: OpenDocument) => {
    const index = documents.indexOf(item);
    const remaining = documents.filter((entry) => entry !== item);
    setDocuments(remaining);
    if (item.key === activeKey) {
      const next = remaining[Math.min(index, remaining.length - 1)];
      if (next) select(next);
      else navigate(item.manifest.library.kind);
    }
  };
  const current = documents.find((item) => item.key === activeKey);
  return (
    <div className="reader-workspace">
      {!!documents.length && (
        <div
          className="reader-tabs"
          data-single-file={documents.length === 1}
          ref={tabsRef}
          role="tablist"
          aria-label="已打开的文件"
        >
          {documents.map((item, index) => (
            <div
              className={`reader-tab ${item.key === activeKey ? 'selected' : ''}`}
              key={item.key}
            >
              <button
                type="button"
                role="tab"
                aria-selected={item.key === activeKey}
                tabIndex={item.key === activeKey ? 0 : -1}
                id={`reader-tab-${index}`}
                aria-controls={`reader-panel-${index}`}
                title={`${item.manifest.library.name} / ${item.path}`}
                onClick={() => select(item)}
                onKeyDown={(event) => {
                  let target = index;
                  if (event.key === 'ArrowRight') target = (index + 1) % documents.length;
                  else if (event.key === 'ArrowLeft')
                    target = (index + documents.length - 1) % documents.length;
                  else if (event.key === 'Home') target = 0;
                  else if (event.key === 'End') target = documents.length - 1;
                  else if (event.key === 'Delete') {
                    close(item);
                    return;
                  } else return;
                  event.preventDefault();
                  select(documents[target]);
                  tabsRef.current
                    ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                    [target]?.focus();
                }}
              >
                {item.path.split('/').pop()}
              </button>
              <button
                type="button"
                className="reader-tab-close"
                aria-label={`关闭文件 ${item.path}`}
                onClick={() => close(item)}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="reader-panels">
        {documents.map((item, index) => {
          const isActive = item.key === activeKey;
          return (
            <div
              key={item.key}
              className="reader-panel"
              role="tabpanel"
              id={`reader-panel-${index}`}
              aria-labelledby={`reader-tab-${index}`}
              hidden={!isActive}
            >
              <ReaderPanel
                document={item}
                active={isActive}
                user={props.user}
                reimport={props.reimport}
                line={isActive ? props.line : undefined}
                heading={isActive ? props.heading : undefined}
                jump={isActive ? props.jump : 0}
                theme={props.theme}
                setTheme={props.setTheme}
                wrap={props.wrap}
                offline={props.offline}
                navigate={props.navigate}
                notify={props.notify}
                onOutline={props.onOutline}
                handleError={props.handleError}
              />
            </div>
          );
        })}
        {!current && (
          <div className="reader-empty" role={props.projectError ? 'alert' : undefined}>
            {props.projectError ? (
              <CloudOff size={35} />
            ) : path && (!manifest || manifest.library.id !== libraryId) ? (
              <LoaderCircle className="spin" size={30} />
            ) : (
              <BookOpen size={35} />
            )}
            <p>
              {props.projectError ||
                (path
                  ? manifest &&
                    manifest.library.id === libraryId &&
                    !manifest.files.some((file) => file.path === path)
                    ? '这份文件已移动或删除，请从目录重新选择'
                    : '正在打开文件…'
                  : '选择文件开始阅读')}
            </p>
            {props.projectError && (
              <div className="project-recovery-actions">
                <button className="button primary" onClick={props.retryProject}>
                  重试打开项目
                </button>
                <button className="button" onClick={() => navigate(props.libraryKind)}>
                  回到项目列表
                </button>
              </div>
            )}
            {!storeEdition && !props.projectError &&
              !path &&
              manifest?.library.kind === 'notes' &&
              !manifest.files.length && (
                <button className="button primary" disabled={props.offline} onClick={props.connect}>
                  设置云端同步
                </button>
              )}
          </div>
        )}
      </div>
    </div>
  );
});

export default ReaderWorkspace;

function RecoveredAnnotations({ identity }: { identity: ReaderIdentity }) {
  const { annotations } = annotationStore(readerKey('annotations', identity), identity, () => {}).getSnapshot();
  if (!annotations.length) return null;
  return (
    <section className="recovered-annotations" aria-label="本机批注">
      {annotations.map((item) => (
        <article key={item.id}>
          <blockquote>L{item.line} · {item.snippet}</blockquote>
          <p>{item.note}</p>
        </article>
      ))}
    </section>
  );
}

interface ReaderPanelProps {
  document: OpenDocument;
  active: boolean;
  user: User;
  reimport: () => void;
  line?: number;
  heading?: string;
  jump: number;
  theme: ReaderTheme;
  setTheme: (theme: ReaderTheme) => void;
  wrap: boolean;
  offline: boolean;
  navigate: WorkspaceProps['navigate'];
  notify: (message: string) => void;
  onOutline: (items: OutlineItem[]) => void;
  handleError: (error: unknown) => void;
}

const ReaderPanel = memo(function ReaderPanel({
  document,
  active,
  ...props
}: ReaderPanelProps) {
  const { user, notify, handleError, onOutline } = props;
  const { manifest, path } = document;
  const file = manifest.files.find((entry) => entry.path === path);
  const [loaded, setLoaded] = useState<{ text: string; url: string; file: FileEntry }>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const imageUrl = useRef('');
  useEffect(
    () => () => {
      if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
    },
    [],
  );
  // Keep the source hash paired with the displayed content until its replacement arrives.
  const displayedManifest = useMemo(
    () =>
      !loaded || file?.hash === loaded.file.hash
        ? manifest
        : {
            ...manifest,
            files: manifest.files.map((entry) => (entry.path === path ? loaded.file : entry)),
          },
    [manifest, loaded, path, file?.hash],
  );
  const hash = file?.hash;
  const local = isLocalUser(user);
  const localRevision = local ? manifest.library.revision : undefined;
  const identity = useMemo(
    () => ({ userId: user.id, libraryId: manifest.library.id, path }),
    [user.id, manifest.library.id, path],
  );
  const missingSource = local && !!file && !!error && !loaded;
  const recovered = missingSource && file.isText && manifest.library.kind === 'notes' &&
    /\.(md|mdown|markdown|markdn)$/i.test(path) ? documentStore(identity).getSnapshot() : undefined;
  const hasCopy = !!(recovered?.draft || recovered?.copy);
  useEffect(() => {
    if (!file) return;
    if (readerMediaType(file.path) && !file.isText) {
      setLoaded({ text: '', url: '', file });
      setError('');
      return;
    }
    const controller = new AbortController();
    setError('');
    void (async () => {
      try {
        const blob = await fileBlob(user, manifest.library.id, file, true, controller.signal);
        const text = file.isText ? await blob.text() : '';
        if (controller.signal.aborted) return;
        const objectUrl = file.mediaType.startsWith('image/') ? URL.createObjectURL(blob) : '';
        const previousUrl = imageUrl.current;
        imageUrl.current = objectUrl;
        setLoaded({ text, url: objectUrl, file });
        if (previousUrl) URL.revokeObjectURL(previousUrl);
      } catch (cause: any) {
        if (controller.signal.aborted) return;
        setError(cause.message || '文件打开失败，请重试');
        if (cause instanceof HttpError && cause.status === 401) handleError(cause);
      }
    })();
    return () => {
      controller.abort();
    };
    // A tab retains its request, content and reader while another tab is active.
  }, [user.id, manifest.library.id, path, hash, attempt, localRevision]);
  useEffect(() => {
    if (active && loaded) {
      try {
        localStorage.setItem(`codesip:reading:${user.id}:${manifest.library.id}`, path);
      } catch {
        /* Best effort. */
      }
    }
  }, [active, loaded, user.id, manifest.library.id, path]);
  const outline = useCallback(
    (items: OutlineItem[]) => {
      if (active) onOutline(items);
    },
    [active, onOutline],
  );
  const navigate = useCallback(
    (target: string, line?: number, heading?: string) => {
      props.navigate(manifest.library.kind, manifest.library.id, target, line, heading);
    },
    [props.navigate, manifest.library.id, manifest.library.kind],
  );
  return (
    <>
      {(!file || error) && (
        <div className="reader-file-error" data-recovery={missingSource} role="alert">
          <CloudOff size={18} />
          <span>{missingSource ? '本机原文缺失' : file ? error : '文件已从项目移除；这里保留上次打开的内容'}</span>
          {missingSource ? (
            <button type="button" onClick={props.reimport}>
              <FileInput size={15} aria-hidden="true" /> 重新导入原文
            </button>
          ) : file && (
            <button type="button" onClick={() => setAttempt((n) => n + 1)}>
              重试
            </button>
          )}
        </div>
      )}
      <Suspense fallback={<ReaderLoading />}>
        {!loaded && !hasCopy ? (
          missingSource ? <RecoveredAnnotations identity={identity} /> : !error && <ReaderLoading />
        ) : loaded && readerMediaType(loaded.file.path) && !loaded.file.isText ? (
          <ReaderMedia
            user={user}
            libraryId={manifest.library.id}
            file={loaded.file}
            active={active}
            offline={props.offline}
          />
        ) : !loaded || (/\.(md|mdown|markdown|markdn)$/i.test(path) && loaded.file.isText) ? (
          <MarkdownReader
            active={active}
            theme={props.theme}
            setTheme={props.setTheme}
            line={props.line}
            heading={props.heading}
            jump={props.jump}
            onOutline={outline}
            text={loaded?.text ?? ''}
            sourceAvailable={!!loaded}
            path={path}
            user={user}
            manifest={displayedManifest}
            offline={props.offline}
            navigate={navigate}
            notify={notify}
          />
        ) : loaded.url ? (
          <div className="image-reader">
            <img src={loaded.url} alt={path} />
          </div>
        ) : loaded.file.isText ? (
          <CodeReader
            active={active}
            identity={identity}
            sourceHash={loaded.file.hash}
            notify={notify}
            text={loaded.text}
            path={path}
            dark={props.theme === 'warm-slate'}
            wrap={props.wrap}
            line={props.line}
            jump={props.jump}
            onOutline={outline}
          />
        ) : (
          <div className="reader-empty">
            <File size={35} />
            <p>这个文件暂不支持预览</p>
          </div>
        )}
      </Suspense>
    </>
  );
});
