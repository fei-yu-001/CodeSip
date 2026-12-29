import { storeEdition } from './edition';
import { StartupView, DialogLoading } from './LoadingView';
import { getUpdateState, subscribeUpdates } from './appUpdates';
import './home.css';
import type { ImportRequest, ImportResult } from './ImportDialog';
import { Tree, makeTree } from './LibraryTree';
import Brand from './Brand';
import AuthScreen from './account/AuthScreen';
import { useAccountSession, type LogoutOptions } from './account/useAccountSession';
import type { FileShareRequest } from './mobile/FileShareDialog';
import { sessionSignal } from './data/session';
import { isLocalUser } from './localAccount';
import { readServerUrl } from './serverSettings';
import { useNativeImport } from './mobile/useNativeImport';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CloudOff,
  Cloud,
  Laptop,
  Smartphone,
  Code2,
  Copy,
  Download,
  File,
  FileCode2,
  FileText,
  FolderOpen,
  GitBranch,
  Layers3,
  Link2,
  LocateFixed,
  LoaderCircle,
  LogOut,
  Menu,
  Maximize2,
  Minimize2,
  MessageCircle,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Settings2,
  ShieldCheck,
  Share2,
  Trash2,
  UploadCloud,
  Wifi,
  WifiOff,
  WrapText,
  UserRound,
  X,
} from 'lucide-react';
import type { FileEntry, Library, LibraryKind, Manifest, SearchResult } from '../../shared/types';
import { PageMain } from '../../shared/a11y/PageMain';
import { SkipLink } from '../../shared/a11y/SkipLink';
import { formatDocumentTitle, useDocumentTitle } from '../../shared/a11y/useDocumentTitle';
import { api, HttpError } from './data/http';
import { cached, save, remove } from './data/localCache';
import { cacheGeneration } from './data/session';
import {
  cachedLibraries,
  manifestKey,
  fileBlob,
  downloadLibrary,
  removeLibraryCache,
  cacheFileRemoval,
} from './data/libraryRepository';
import { formatBytes, relativeDate } from './format';
import { readTheme, type ReaderTheme, type OutlineItem } from './readerState';
import { navigateHash, useDismissibleLayer } from './readerNavigation';
import Modal from './Modal';
import { useLibrarySync } from './useLibrarySync';
import LibrarySyncStatus from './LibrarySyncStatus';
import './sync-setup.css';
import ReaderWorkspace from './ReaderWorkspace';
import MobileReaderToolbar from './MobileReaderToolbar';
import './reader-space.css';
import QiqiHost from './QiqiHost';
import { openQiqi } from './qiqiChat';
import ReadingThemeMenu from './ReadingThemeMenu';
import SystemSettingsDialog from './SystemSettingsDialog';
import {
  applyWallpaperToDocument,
  clearCustomWallpaper,
  loadCustomWallpaper,
  readWallpaperSettings,
  saveCustomWallpaper,
  writeWallpaperSettings,
  type StoredCustomWallpaper,
  type WallpaperPreset,
  type WallpaperSettings,
} from './wallpaperTheme';
import './wallpaper.css';
import { applyLang, readLang, UI_COPY, type AppLang } from './i18n';
import { retainLocalArchives, type LibraryListing } from './data/libraryCatalog';
import './library-archives.css';
import LibraryCard from './LibraryCard';
import { removeLibraryReaderData } from './readerIdentity';
import './file-management.css';
import './reader-layout-improvements.css';
import {
  loadProjectManifest,
  readProjectRoute,
  ProjectManifestMismatchError,
} from './projectNavigation';

const FileGraph = lazy(() => import('./FileGraph'));
const ImportDialog = storeEdition ? null : lazy(() => import('./ImportDialog'));
const LocalImportDialog = lazy(() => import('./LocalImportDialog'));
const AccountDialog = storeEdition ? null : lazy(() => import('./account/AccountDialog'));
const FileShareDialog = lazy(() => import('./mobile/FileShareDialog'));
const LanSyncDialog = storeEdition ? null : lazy(() => import('./LanSyncDialog'));

type DeleteTarget = { library: Library; file?: FileEntry };
const readRoute = () => readProjectRoute(location.hash);
export default function App() {
  const update = useSyncExternalStore(subscribeUpdates, getUpdateState);
  const [showGraph, setShowGraph] = useState(false);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [message, setMessage] = useState('');
  const notify = useCallback((value: string) => setMessage(value), []);
  const {
    user,
    boot,
    needsSetup,
    sessionWarning,
    cloudLogin,
    serverUrl,
    serverReady,
    connectCloud,
    checkServer,
    updateServerUrl,
    cancelCloudLogin,
    login,
    logout,
  } = useAccountSession(notify, setOffline);
  const localMode = storeEdition || isLocalUser(user);

  const [route, setRoute] = useState(readRoute),
    [libraries, setLibraries] = useState<LibraryListing[]>([]),
    [librariesLoading, setLibrariesLoading] = useState(true),
    [manifest, setManifest] = useState<Manifest>(),
    [busy, setBusy] = useState(false);
  const [query, setQuery] = useState(''),
    [fileFilter, setFileFilter] = useState(''),
    [results, setResults] = useState<SearchResult[] | null>(null),
    [searchBusy, setSearchBusy] = useState(false),
    [showSearch, setShowSearch] = useState(false),
    [showTree, setShowTree] = useState(false),
    [showOutline, setShowOutline] = useState(false);
  const [modal, setModal] = useState<
      'import' | 'local-import' | 'connect' | 'lan' | 'delete' | 'account' | 'settings' | null
    >(null),
    [name, setName] = useState(''),
    [importRequest, setImportRequest] = useState<ImportRequest>({ kind: 'notes', nonce: 0 }),
    [localImportRequest, setLocalImportRequest] = useState<{
      kind: LibraryKind;
      target?: string;
      directory?: string;
      file?: File;
      nonce: number;
    }>({ kind: 'notes', nonce: 0 }),
    [token, setToken] = useState(''),
    [createdSyncLibrary, setCreatedSyncLibrary] = useState<Library>(),
    [deletedLibraryId, setDeletedLibraryId] = useState<string>(),
    [deletedFile, setDeletedFile] = useState<{ libraryId: string; path: string }>(),
    [deleteTarget, setDeleteTarget] = useState<DeleteTarget>(),
    [deleteError, setDeleteError] = useState(''),
    [progress, setProgress] = useState(''),
    [outline, setOutline] = useState<OutlineItem[]>([]);
  useEffect(() => {
    if (modal !== 'import')
      setImportRequest((previous) => ({ kind: previous.kind, nonce: previous.nonce }));
  }, [modal]);
  const syncLibrary =
    createdSyncLibrary ||
    (manifest?.library.id === route.id && manifest?.library.kind === 'notes'
      ? manifest.library
      : undefined);
  useEffect(() => {
    if (modal !== 'connect') {
      setCreatedSyncLibrary(undefined);
      setToken('');
    }
  }, [modal]);
  const [projectError, setProjectError] = useState('');
  const [sharing, setSharing] = useState<FileShareRequest>();
  useEffect(() => setSharing(undefined), [user?.id, route.id, route.file]);
  const [theme, setTheme] = useState<ReaderTheme>(readTheme);
  const dark = theme === 'warm-slate';
  const [lang, setLang] = useState<AppLang>(readLang);
  const t = UI_COPY[lang];
  const [jump, setJump] = useState(0);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [showEmptyLibs, setShowEmptyLibs] = useState(false);
  const [notesOnly, setNotesOnly] = useState(true);
  const [locateFile, setLocateFile] = useState(0);
  const [wrap, setWrap] = useState(localStorage.getItem('codesip:wrap') !== 'false');
  const [wallpaper, setWallpaper] = useState<WallpaperSettings>(readWallpaperSettings);
  const [customWallpaper, setCustomWallpaper] = useState<StoredCustomWallpaper | null>(null);
  useEffect(() => {
    let alive = true;
    void loadCustomWallpaper().then((photo) => {
      if (alive) setCustomWallpaper(photo);
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    writeWallpaperSettings(wallpaper);
    applyWallpaperToDocument(wallpaper, customWallpaper, !!route.id);
  }, [wallpaper, customWallpaper, route.id]);
  const selectWallpaperPreset = useCallback((preset: WallpaperPreset) => {
    setTheme(preset.recommendedTheme);
    setWallpaper((prev) => ({ ...prev, id: preset.id }));
  }, []);
  const selectWallpaperNone = useCallback(() => {
    setWallpaper((prev) => ({ ...prev, id: 'none' }));
  }, []);
  const selectWallpaperCustom = useCallback(() => {
    setWallpaper((prev) => ({ ...prev, id: 'custom' }));
  }, []);
  const uploadCustomWallpaper = useCallback(
    async (photo: StoredCustomWallpaper) => {
      const persisted = await saveCustomWallpaper(photo);
      setCustomWallpaper(photo);
      setWallpaper((prev) => ({ ...prev, id: 'custom', customLabel: photo.label }));
      notify(persisted ? '自定义壁纸已保存到本机' : '壁纸已应用（本机存储受限，刷新后可能需重选）');
    },
    [notify],
  );
  const removeCustomWallpaper = useCallback(async () => {
    await clearCustomWallpaper();
    setCustomWallpaper(null);
    setWallpaper((prev) => (prev.id === 'custom' ? { ...prev, id: 'none', customLabel: undefined } : { ...prev, customLabel: undefined }));
    notify('已移除自定义壁纸');
  }, [notify]);
  const updateWallpaperSettings = useCallback((patch: Partial<WallpaperSettings>) => {
    setWallpaper((prev) => ({ ...prev, ...patch }));
  }, []);
  const [offlineSaved, setOfflineSaved] = useState(false);
  const [qiqiHomeOpen, setQiqiHomeOpen] = useState(false);
  useEffect(() => {
    const onState = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail;
      setQiqiHomeOpen(!!detail?.open);
    };
    window.addEventListener('codesip:qiqi-home-state', onState);
    return () => window.removeEventListener('codesip:qiqi-home-state', onState);
  }, []);
  useEffect(() => {
    if (route.id) setQiqiHomeOpen(false);
  }, [route.id]);
  useEffect(() => {
    const cacheFailure = () => notify('本机存档未能保存，请检查存储空间；当前内容仍可阅读');
    const nativeFailure = () => notify('本机沙箱备份未能写入，Web 缓存仍保留；请检查存储空间');
    window.addEventListener('codesip:cache-write-failed', cacheFailure);
    window.addEventListener('codesip:native-storage-failed', nativeFailure);
    return () => {
      window.removeEventListener('codesip:cache-write-failed', cacheFailure);
      window.removeEventListener('codesip:native-storage-failed', nativeFailure);
    };
  }, [notify]);
  const searchSeq = useRef(0);
  const manifestSeq = useRef(0);
  const routeScopeRef = useRef({ kind: route.kind, id: route.id });
  routeScopeRef.current = { kind: route.kind, id: route.id };
  const setRouteTo = useCallback(
    (kind: LibraryKind, id?: string, file?: string, line?: number, heading?: string) => {
      if (line !== undefined || heading !== undefined) setJump((value) => value + 1);
      const query = file
        ? `?file=${encodeURIComponent(file)}${line !== undefined ? `&line=${line}` : ''}${heading ? `&heading=${encodeURIComponent(heading)}` : ''}`
        : '';
      navigateHash(`${kind}${id ? '/' + id : ''}${query}`);
    },
    [],
  );
  const previousUserId = useRef(user.id);
  // Session restore replaces the LOCAL_USER placeholder during boot; only
  // post-boot account switches (login/logout) should reset the route.
  const sessionSettled = useRef(false);
  useEffect(() => {
    if (previousUserId.current === user.id) return;
    previousUserId.current = user.id;
    if (!sessionSettled.current) return;
    manifestSeq.current++;
    setManifest(undefined);
    setLibraries([]);
    setModal(null);
    setRouteTo('code');
  }, [user.id, setRouteTo]);
  // Declared after the user-change effect so the boot-time restore commit
  // (setUser + setBoot(false) batched) is still treated as a restore.
  useEffect(() => {
    if (!boot) sessionSettled.current = true;
  }, [boot]);
  const logoutLocal = useCallback(
    async (options: LogoutOptions = {}) => {
      manifestSeq.current++;
      try {
        await logout(options);
      } finally {
        setModal(null);
        setBusy(false);
        setLibraries([]);
        setManifest(undefined);
        location.hash = '';
      }
    },
    [logout],
  );
  const handleError = useCallback(
    (error: unknown) => {
      if (error instanceof HttpError && error.status === 401) {
        void logoutLocal({ preserveDrafts: true }).catch((cause: Error) => notify(cause.message));
        notify('登录已过期，请重新登录');
      } else notify((error as Error).message || '操作失败，请重试');
    },
    [logoutLocal, notify],
  );
  useEffect(() => {
    const hash = () => {
      setRoute(readRoute());
      setShowGraph(false);
      setShowTree(false);
      setShowSearch(false);
      setResults(null);
      setQuery('');
    };
    window.addEventListener('hashchange', hash);
    return () => window.removeEventListener('hashchange', hash);
  }, []);
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.colorScheme = theme === 'warm-slate' ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute(
        'content',
        theme === 'warm-slate'
          ? '#141518'
          : theme === 'sepia-parchment'
            ? '#EFE6D5'
            : '#F8F6F0',
      );
    }
    try {
      (window as Window & { CodeSipUi?: { setTheme?: (value: string) => unknown } }).CodeSipUi?.setTheme?.(theme);
    } catch {
      /* Native system bar sync is optional outside packaged apps. */
    }
    try {
      localStorage.setItem('codesip:reader-theme', theme);
      localStorage.setItem('codesip:theme', theme === 'warm-slate' ? 'dark' : 'light');
    } catch {
      /* Theme changes still work without storage. */
    }
  }, [theme]);
  useEffect(() => {
    localStorage.setItem('codesip:wrap', String(wrap));
  }, [wrap]);
  useEffect(() => {
    applyLang(lang);
  }, [lang]);
  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => setMessage(''), 5000);
    return () => clearTimeout(timeout);
  }, [message]);
  const refresh = useCallback(
    async (force = false) => {
      if (!user) return;
      const generation = cacheGeneration();
      setLibrariesLoading(true);
      try {
        if (localMode) {
          const local = (await cachedLibraries(user!)) || [];
          if (generation !== cacheGeneration()) return;
          setLibraries(local);
          // The local space never contacts the server, so it must not overwrite
          // the real connectivity state that a restored cloud session relies on.
          return;
        }
        if (!force) {
          const local = await cachedLibraries(user);
          if (generation !== cacheGeneration()) return;
          if (local) {
            setLibraries(local);
            return;
          }
        }
        const data = await api<{ libraries: Library[] }>('/libraries');
        if (generation !== cacheGeneration()) return;
        const next = retainLocalArchives(data.libraries, (await cachedLibraries(user)) || []);
        if (generation !== cacheGeneration()) return;
        setLibraries(next);
        await save(`${user.id}:libraries`, next);
        setOffline(false);
      } catch (e) {
        if (generation !== cacheGeneration()) return;
        if (!(e instanceof HttpError)) {
          setLibraries((await cachedLibraries(user)) || []);
          setOffline(true);
        } else handleError(e);
      } finally {
        if (generation === cacheGeneration()) setLibrariesLoading(false);
      }
    },
    [user, localMode, handleError],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    const refreshLocal = () => void refresh(true);
    window.addEventListener('codesip:local-library-changed', refreshLocal);
    return () => window.removeEventListener('codesip:local-library-changed', refreshLocal);
  }, [refresh]);
  useEffect(() => {
    const online = () => setOffline(false);
    const off = () => setOffline(true);
    window.addEventListener('online', online);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', off);
    };
  }, [refresh]);
  const loadManifest = useCallback(async () => {
    const seq = ++manifestSeq.current;
    setProjectError('');
    if (!user || !route.id) {
      setManifest(undefined);
      return;
    }
    if (localMode) {
      const local = await cached<Manifest>(manifestKey(user, route.id));
      if (seq !== manifestSeq.current) return;
      if (local?.library.id === route.id) {
        setManifest(local);
        setProjectError('');
      } else {
        setManifest(undefined);
        setProjectError('这个本机项目目录无法读取，请返回资料库重新导入。');
      }
      return;
    }
    try {
      const result = await loadProjectManifest({
        user,
        libraryId: route.id,
        online: navigator.onLine,
      });
      // A late response must not write private data after logout or a newer navigation.
      if (seq !== manifestSeq.current) return;
      if (result.source === 'network') {
        await save(manifestKey(user, route.id), result.manifest).catch(() =>
          notify('本机存档未能保存，请检查存储空间'),
        );
        if (seq !== manifestSeq.current) return;
        setOffline(false);
      }
      setManifest(result.manifest);
    } catch (e) {
      if (seq !== manifestSeq.current) return;
      if (e instanceof HttpError && e.status === 401) {
        handleError(e);
        return;
      }
      setManifest(undefined);
      if (e instanceof HttpError) {
        setProjectError(
          e.status === 404
            ? '找不到这个项目：它可能已被删除，或不属于当前账号。'
            : e.message || '项目读取失败，请重试',
        );
      } else if (e instanceof ProjectManifestMismatchError) {
        setProjectError(e.message);
      } else {
        setProjectError(
          navigator.onLine
            ? '无法连接服务器，这个项目还没有本机存档。请检查网络后重试。'
            : '这个项目尚未下载，请联网后打开',
        );
      }
    }
  }, [user, localMode, route.id, handleError, notify]);
  const latestLoadManifest = useRef(loadManifest);
  latestLoadManifest.current = loadManifest;
  const librarySync = useLibrarySync({
    user: localMode ? null : user,
    currentId: route.id,
    blocked: !!progress || busy,
    notify,
    onError: handleError,
    onSynced: async (result) => {
      setLibraries(result.libraries);
      setOffline(false);
      // Refresh only the active project's successfully published directory.
      // Failed source downloads retain the reader and its previous revision.
      if (
        result.projects.some(
          (project) =>
            project.libraryId === route.id &&
            !project.failures.some(
              (failure) => failure.stage === 'manifest' || failure.stage === 'files',
            ),
        )
      )
        await latestLoadManifest.current();
    },
  });
  const isRefreshing = librarySync.running;
  const syncProgress = librarySync.progress;
  useEffect(() => {
    setManifest(undefined);
    setOfflineSaved(false);
    setFileFilter('');
    setOutline([]);
    void loadManifest();
    return () => {
      manifestSeq.current++;
    };
  }, [loadManifest]);
  useEffect(() => {
    if (
      !user ||
      !route.id ||
      !manifest ||
      manifest.library.id !== route.id ||
      route.file ||
      !manifest.files.length
    )
      return;
    const remembered =
      localStorage.getItem(`codesip:reading:${user!.id}:${manifest.library.id}`) ||
      localStorage.getItem(`codesip:reading:${manifest.library.id}`);
    const target =
      manifest.files.find((f) => f.path === remembered) ||
      manifest.files.find((f) => /^readme\.md$/i.test(f.path)) ||
      manifest.files.find((f) => f.isText);
    if (target)
      navigateHash(`${route.kind}/${route.id}?file=${encodeURIComponent(target.path)}`, true);
  }, [user, manifest, route.id, route.file]);
  useEffect(() => {
    if (!user || !manifest) return;
    let active = true;
    cached<{ revision: number }>(`${user.id}:offline:${manifest.library.id}`).then((value) => {
      if (active) setOfflineSaved(value?.revision === manifest.library.revision);
    });
    return () => {
      active = false;
    };
  }, [user, manifest]);
  const visibleLibraries = useMemo(
    () =>
      libraries.filter(
        (l) =>
          (localMode || !l.localOnly) &&
          l.kind === route.kind &&
          l.name.toLowerCase().includes(query.toLowerCase()),
      ),
    [libraries, route.kind, query, localMode],
  );
  const localArchives = libraries.filter(
    (library) =>
      !localMode &&
      library.localOnly &&
      library.kind === route.kind &&
      library.name.toLowerCase().includes(query.toLowerCase()),
  );
  const { activeLibraries, emptyLibraries } = useMemo(() => {
    const active: Library[] = [];
    const empty: Library[] = [];
    for (const lib of visibleLibraries) {
      if (lib.fileCount > 0) active.push(lib);
      else empty.push(lib);
    }
    return { activeLibraries: active, emptyLibraries: empty };
  }, [visibleLibraries]);
  const isImageFile = (p: string) => /\.(png|jpe?g|webp|gif|svg|avif|bmp|ico)$/i.test(p);
  const { noteFiles, assetFiles } = useMemo(() => {
    const notes: string[] = [];
    const assets: string[] = [];
    for (const f of manifest?.files || []) {
      if (isImageFile(f.path)) assets.push(f.path);
      else notes.push(f.path);
    }
    return { noteFiles: notes, assetFiles: assets };
  }, [manifest]);

  const tree = useMemo(() => {
    let paths = (manifest?.files || []).map((f) => f.path);
    if (manifest?.library.kind === 'notes' && notesOnly) {
      paths = paths.filter((p) => !isImageFile(p));
    }
    const filter = fileFilter.trim().toLowerCase();
    if (filter) paths = paths.filter((p) => p.toLowerCase().includes(filter));
    return makeTree(paths);
  }, [manifest, fileFilter, notesOnly]);
  const currentFile = manifest?.files.find((f) => f.path === route.file);
  const isMarkdown = !!route.file && /\.(md|mdown|markdown|markdn)$/i.test(route.file);
  const openFile = useCallback(
    (path: string, line?: number) => {
      const { kind, id } = routeScopeRef.current;
      setRouteTo(kind, id, path, line);
      setShowSearch(false);
      setShowTree(false);
      setShowOutline(false);
    },
    [setRouteTo],
  );
  function openImport(directory?: string) {
    const current = manifest && manifest.library.id === route.id ? manifest.library : undefined;
    if (localMode) {
      setLocalImportRequest((previous) => ({
        nonce: previous.nonce + 1,
        kind: current?.kind || route.kind,
        target: current?.id,
        directory:
          directory ??
          (current && route.file?.includes('/')
            ? route.file.slice(0, route.file.lastIndexOf('/'))
            : ''),
      }));
      setModal('local-import');
      return;
    }
    setImportRequest((previous) => ({
      nonce: previous.nonce + 1,
      kind: current?.kind || route.kind,
      target: current?.id,
      directory:
        directory ??
        (current && route.file?.includes('/')
          ? route.file.slice(0, route.file.lastIndexOf('/'))
          : ''),
    }));
    setModal('import');
  }
  useNativeImport(
    user,
    !boot &&
      !busy &&
      (!modal ||
        (modal === 'import' && !!importRequest.native) ||
        (modal === 'local-import' && !!localImportRequest.file)),
    (file, kind) => {
      const current = manifest && manifest.library.id === route.id ? manifest.library : undefined;
      if (localMode) {
        setLocalImportRequest((previous) => ({
          nonce: previous.nonce + 1,
          kind: current?.kind || kind,
          target: current?.id,
          directory:
            current && route.file?.includes('/')
              ? route.file.slice(0, route.file.lastIndexOf('/'))
              : '',
          file,
        }));
        setModal('local-import');
        return;
      }
      setImportRequest((previous) => ({
        nonce: previous.nonce + 1,
        kind: current?.kind || kind,
        target: current?.id,
        directory:
          current && route.file?.includes('/')
            ? route.file.slice(0, route.file.lastIndexOf('/'))
            : '',
        file,
        native: true,
      }));
      setModal('import');
    },
    notify,
  );
  function shareCurrentFile() {
    if (!user || !manifest || !currentFile) return;
    setSharing({
      name: currentFile.path.split('/').pop()!,
      read: (signal) => fileBlob(user, manifest.library.id, currentFile, true, signal),
    });
  }
  function finishLocalImport(result: {
    library: Library;
    imported: number;
    skipped: number;
    firstPath?: string;
  }) {
    setModal(null);
    if (route.id === result.library.id) void loadManifest();
    else setManifest(undefined);
    void refresh(true);
    setRouteTo(result.library.kind, result.library.id, result.firstPath);
    notify(
      result.imported
        ? `已导入 ${result.imported} 个文件${result.skipped ? `，跳过 ${result.skipped} 个同名文件` : ''}，仅保存在本机`
        : '已跳过全部同名文件',
    );
  }
  async function finishImport(result: ImportResult) {
    // The upload is already committed. Close before refreshing so a failed
    // manifest request cannot invite an accidental second import.
    setModal(null);
    const signal = sessionSignal();
    let retained = route.id === result.library.id ? route.file : result.firstPath;
    try {
      await refresh(true);
      signal.throwIfAborted();
      const updated = await api<Manifest>(`/libraries/${result.library.id}/manifest`, { signal });
      await save(manifestKey(user!, result.library.id), updated);
      signal.throwIfAborted();
      if (route.id === result.library.id) setManifest(updated);
      if (!updated.files.some((file) => file.path === retained)) retained = result.firstPath;
      setRouteTo(result.library.kind, result.library.id, retained);
      notify(
        result.imported
          ? `已导入 ${result.imported} 个文件${result.skipped ? `，跳过 ${result.skipped} 个同名文件` : ''}`
          : '已跳过全部同名文件',
      );
    } catch (cause) {
      if (!signal.aborted) {
        setRouteTo(result.library.kind, result.library.id, retained);
        notify('文件已导入，目录刷新失败，请点击同步');
      }
    }
  }
  async function connect() {
    setBusy(true);
    try {
      let lib = syncLibrary;
      if (!lib || lib.kind !== 'notes') {
        lib = (
          await api<{ library: Library }>('/libraries', {
            method: 'POST',
            body: JSON.stringify({ name: name.trim() || '我的学习笔记', kind: 'notes' }),
          })
        ).library;
        setCreatedSyncLibrary(lib);
        await refresh(true);
      }
      const data = await api<{ token: string }>(`/libraries/${lib.id}/token`, { method: 'POST' });
      setToken(
        JSON.stringify({
          server: readServerUrl() || location.origin,
          libraryId: lib.id,
          token: data.token,
        }),
      );
      notify('连接信息已生成，仅在这里显示一次');
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  }
  async function saveOffline() {
    if (localMode && manifest && !busy && !isRefreshing) {
      setOfflineSaved(true);
      notify('本机资料库已保存在此设备');
      return;
    }
    if (!user || !manifest || busy || isRefreshing) return;
    setProgress('准备保存…');
    try {
      await downloadLibrary(user, manifest, (done, total) => setProgress(`${done} / ${total}`));
      setOfflineSaved(true);
      notify('已保存完整离线副本，包含图片与附件');
    } catch (e) {
      handleError(e);
    } finally {
      setProgress('');
    }
  }
  async function performSearch(event: FormEvent) {
    event.preventDefault();
    if (!route.id || !query.trim() || !user || !manifest) return;
    const seq = ++searchSeq.current;
    setSearchBusy(true);
    try {
      if (localMode || offline || offlineSaved) {
        const matches: SearchResult[] = [];
        for (const file of manifest.files.filter((f) => f.isText)) {
          const body = await fileBlob(user, manifest.library.id, file, false)
            .then((b) => b.text())
            .catch(() => '');
          const lines = body.split('\n');
          const n = lines.findIndex((l) => l.toLowerCase().includes(query.toLowerCase()));
          if (n >= 0 || file.path.toLowerCase().includes(query.toLowerCase()))
            matches.push({
              path: file.path,
              line: Math.max(1, n + 1),
              snippet: n >= 0 ? lines[n].trim().slice(0, 220) : file.path,
            });
          if (matches.length >= 60) break;
        }
        if (seq === searchSeq.current) setResults(matches);
      } else {
        const data = await api<{ results: SearchResult[] }>(
          `/libraries/${route.id}/search?q=${encodeURIComponent(query)}`,
        );
        if (seq === searchSeq.current) setResults(data.results);
      }
    } catch (e) {
      handleError(e);
    } finally {
      if (seq === searchSeq.current) setSearchBusy(false);
    }
  }
  const requestDelete = (library: Library, file?: FileEntry) => {
    if (busy || isRefreshing || progress) return;
    setDeleteTarget({ library, file });
    setDeleteError('');
    setShowTree(false);
    setModal('delete');
  };
  async function removeSelected() {
    if (!user || !deleteTarget || busy || isRefreshing || progress) return;
    const target = deleteTarget;
    const id = target.library.id;
    const generation = cacheGeneration();
    setBusy(true);
    setDeleteError('');
    try {
      if (localMode) {
        if (target.file) throw new Error('本机文件删除暂不可用，请删除整个资料库后重新导入');
        await removeLibraryCache(user!, id);
        removeLibraryReaderData(user!.id, id);
        setLibraries((current) => current.filter((library) => library.id !== id));
        if (routeScopeRef.current.id === id) {
          setManifest(undefined);
          setRouteTo(target.library.kind);
        }
        setModal(null);
        notify('本机资料库和离线副本已删除');
        return;
      }
      const updated = target.file
        ? await api<Manifest>(`/libraries/${id}/file`, {
            method: 'DELETE',
            body: JSON.stringify({ path: target.file.path, baseRevision: target.library.revision }),
          })
        : await api(`/libraries/${id}`, { method: 'DELETE' })
            .catch((error) => {
              if (!(error instanceof HttpError && error.status === 404)) throw error;
            })
            .then(() => undefined);
      if (generation !== cacheGeneration()) return;
      if (routeScopeRef.current.id === id) manifestSeq.current++;
      searchSeq.current++;
      setResults(null);
      let localError = false;
      if (updated && target.file) {
        setDeletedFile({ libraryId: id, path: target.file.path });
        setManifest((current) => (current?.library.id === id ? updated : current));
        setLibraries((current) =>
          current.map((library) => (library.id === id ? updated.library : library)),
        );
        try {
          await cacheFileRemoval(user, updated);
        } catch {
          localError = true;
          // Invalidate a stale directory even when storage cannot publish the new one.
          await Promise.allSettled([
            remove(manifestKey(user, id)),
            remove(`${user.id}:offline:${id}`),
          ]);
        }
      } else {
        setDeletedLibraryId(id);
        setLibraries((current) => current.filter((library) => library.id !== id));
        if (routeScopeRef.current.id === id) {
          setManifest(undefined);
          setRouteTo(target.library.kind);
        }
        try {
          await removeLibraryCache(user, id);
          removeLibraryReaderData(user.id, id);
        } catch {
          localError = true;
        }
      }
      if (generation !== cacheGeneration()) return;
      setModal(null);
      notify(
        localError
          ? '云端已删除，本机清理未完成，请联网后重新同步'
          : target.file
            ? '文件已删除，电脑原文件保留'
            : '项目已删除，电脑原文件保留',
      );
    } catch (error) {
      if (generation !== cacheGeneration()) return;
      if (error instanceof HttpError && error.status === 401) handleError(error);
      else
        setDeleteError(
          error instanceof HttpError && error.status === 409
            ? '项目内容已更新，请取消删除并同步后重新确认。'
            : error instanceof HttpError
              ? error.message
              : '未能连接服务，删除未确认。请联网后重试。',
        );
    } finally {
      setBusy(false);
    }
  }
  const synchronize = () => librarySync.run();
  const enterFocus = () => {
    setShowTree(false);
    setShowSearch(false);
    setShowOutline(false);
    setFocused(true);
  };
  useDismissibleLayer(focused && !!route.id, () => setFocused(false));
  useEffect(() => {
    if (!route.id) setFocused(false);
  }, [route.id]);
  useDismissibleLayer(showTree, () => setShowTree(false));
  useDismissibleLayer(showSearch, () => setShowSearch(false));
  useDismissibleLayer(showOutline, () => setShowOutline(false));
  useDismissibleLayer(themeMenuOpen, () => setThemeMenuOpen(false));
  useDismissibleLayer(!!modal && modal !== 'account', () => {
    if (!busy) setModal(null);
  });
  const activeFileName = route.file?.split('/').pop();
  const documentTitle =
    boot || update.startup
      ? 'CodeSip · 饭后溜溜码'
      : !storeEdition && cloudLogin
        ? null
        : route.id
          ? formatDocumentTitle(
              [activeFileName, manifest?.library.name, 'CodeSip'],
              'CodeSip · 饭后溜溜码',
            )
          : formatDocumentTitle(
              [route.kind === 'code' ? t.codeTitle : t.notesTitle, 'CodeSip'],
              'CodeSip · 饭后溜溜码',
            );
  useDocumentTitle(documentTitle, 'CodeSip · 饭后溜溜码');
  if (boot || update.startup) return <StartupView />;
  const toast = message ? (
    <div className="toast" role="status">
      <span>{message}</span>
      <button aria-label="关闭提示" onClick={() => setMessage('')}>
        <X size={16} />
      </button>
    </div>
  ) : null;
  if (!storeEdition && cloudLogin)
    return (
      <>
        <AuthScreen
          setup={needsSetup}
          login={login}
          notify={notify}
          warning={sessionWarning}
          cancel={cancelCloudLogin}
          serverUrl={serverUrl}
          serverReady={serverReady}
          updateServerUrl={updateServerUrl}
          checkServer={checkServer}
        />
        {toast}
      </>
    );
  return (
    <div
      className={`app ${route.id ? 'reading' : ''} ${focused && route.id ? 'reading-focused' : ''}`}
    >
      <SkipLink label={lang === 'en' ? 'Skip to main content' : '跳到主要内容'} />
      <div className="app-wallpaper-backdrop" aria-hidden="true">
        <div className="app-wallpaper-image" />
        <div className="app-wallpaper-veil" />
      </div>
      <aside className="sidebar">
        <Brand />
        <div className="workspace-label">资料库</div>
        <nav aria-label={lang === 'en' ? 'Primary navigation' : '主导航'}>
          <button
            className={route.kind === 'code' ? 'selected' : ''}
            aria-current={route.kind === 'code' ? 'page' : undefined}
            onClick={() => setRouteTo('code')}
          >
            <Code2 size={19} />
            {t.codeShort}
            <span>
              {libraries.filter((l) => (localMode || !l.localOnly) && l.kind === 'code').length}
            </span>
          </button>
          <button
            className={route.kind === 'notes' ? 'selected' : ''}
            aria-current={route.kind === 'notes' ? 'page' : undefined}
            onClick={() => setRouteTo('notes')}
          >
            <BookOpen size={19} />
            {t.notesShort}
            <span>
              {libraries.filter((l) => (localMode || !l.localOnly) && l.kind === 'notes').length}
            </span>
          </button>
          {!storeEdition && (
            <button aria-label="打开阅读助手" aria-haspopup="dialog" onClick={openQiqi}>
              <MessageCircle size={19} />
              {t.assistant}
            </button>
          )}
        </nav>
        <div className="sidebar-bottom">
          <div className="profile">
            <div className="avatar">
              <UserRound size={21} aria-hidden="true" />
            </div>
            <div>
              <strong>{localMode ? '本机空间' : user.username}</strong>
            </div>
            {!storeEdition && (
              <button
                className="icon-button"
                aria-label="退出登录"
                title="管理账号与退出"
                onClick={() => setModal('account')}
              >
                <LogOut size={16} />
              </button>
            )}
          </div>
        </div>
      </aside>
      <PageMain className="main">
        <header className="topbar">
          <div className="breadcrumb">
            {!route.id ? (
              <button
                type="button"
                className="brand-settings-trigger"
                aria-label="打开系统设置"
                title="系统设置"
                onClick={() => setModal('settings')}
              >
                <span className="mobile-brand">
                  <img src="/icon.svg" alt="" />
                </span>
                <span className="brand-settings-name">CodeSip</span>
              </button>
            ) : (
              <>
                <span className="mobile-brand">
                  <img src="/icon.svg" alt="CodeSip" />
                </span>
                <button onClick={() => setRouteTo(route.kind)}>
                  {route.kind === 'code' ? t.codeShort : t.notesShort}
                </button>
                <ChevronRight size={14} />
                <span>{manifest?.library.name || (projectError ? '项目不可用' : '加载中…')}</span>
              </>
            )}
          </div>
          <div className="top-actions">
            {!storeEdition && route.id && (
              <button
                className="icon-button qiqi-launcher"
                aria-label="打开阅读助手"
                aria-haspopup="dialog"
                onClick={openQiqi}
              >
                <MessageCircle size={18} />
                <span>{t.assistant}</span>
              </button>
            )}
            {!storeEdition && offline && (
              <span className="offline-label">
                <WifiOff size={14} /> 离线
              </span>
            )}
            {!storeEdition && !localMode && (
              <button
                className="icon-button sync-button"
                aria-label={isRefreshing ? '正在同步' : '同步'}
                title={isRefreshing ? syncProgress : '同步云端更新和本机修改'}
                disabled={!!progress || isRefreshing}
                onClick={() => void synchronize()}
              >
                <RefreshCw size={17} className={isRefreshing ? 'spin-icon' : ''} />
                <span>{isRefreshing ? t.syncing : t.sync}</span>
              </button>
            )}
            {!storeEdition && (
              <button
                className={
                  localMode ? 'icon-button user-profile-btn local-space-btn' : 'icon-button user-profile-btn'
                }
                aria-label="账号与退出"
                title={`当前空间：${localMode ? '本机' : user.username} (点击管理)`}
                onClick={() => setModal('account')}
              >
                {localMode ? (
                  <>
                    <Cloud size={17} aria-hidden="true" />
                    <span>{t.connect}</span>
                  </>
                ) : (
                  <div className="avatar-mini">
                    <UserRound size={16} aria-hidden="true" />
                  </div>
                )}
              </button>
            )}
            <button
              type="button"
              className="icon-button settings-trigger-btn"
              aria-label="系统设置"
              title="系统设置"
              onClick={() => setModal('settings')}
            >
              <Settings size={17} aria-hidden="true" />
            </button>
          </div>
        </header>
        {!storeEdition && (
          <LibrarySyncStatus sync={librarySync} blocked={!!progress || busy} />
        )}
        {localMode && sessionWarning && (
          <p className="form-hint session-warning" role="alert">
            {sessionWarning}
          </p>
        )}
        {!route.id && (
          <div className="dashboard">
            <section className={`welcome welcome-${route.kind}`} aria-labelledby="collection-title">
              <img
                className="welcome-image"
                src={route.kind === 'notes' ? '/art/notes-study.webp' : '/art/code-study.webp'}
                width="1440"
                height="1080"
                alt=""
                fetchPriority="high"
              />
              <div className="welcome-copy">
                <div className="welcome-heading">
                  <h1 id="collection-title">{route.kind === 'code' ? t.codeTitle : t.notesTitle}</h1>
                  <span className="welcome-count">
                    {librariesLoading
                      ? t.loadingLibraries
                      : t.libraryCount(
                          libraries.filter((library) => (localMode || !library.localOnly) && library.kind === route.kind)
                            .length,
                          route.kind,
                        )}
                  </span>
                </div>
                <div className="collection-actions">
                  {!storeEdition && route.kind === 'notes' && !localMode && (
                    <button
                      className="button primary"
                      disabled={offline}
                      onClick={() => {
                        setToken('');
                        setName('');
                        setModal('connect');
                      }}
                    >
                      <Link2 size={16} />
                      设置云端同步
                    </button>
                  )}
                  {!storeEdition && route.kind === 'notes' && (
                    <button
                      className="button secondary"
                      aria-label="局域网同步"
                      onClick={() => setModal('lan')}
                    >
                      <Wifi size={15} aria-hidden="true" />
                      <span className="action-label-full">{t.lanFull}</span>
                      <span className="action-label-short">{t.lanShort}</span>
                    </button>
                  )}
                  <button
                    className={`button ${localMode || storeEdition || route.kind === 'code' ? 'primary' : 'secondary'}`}
                    aria-label={route.kind === 'code' ? '导入项目' : '导入笔记'}
                    disabled={!localMode && offline}
                    onClick={() => {
                      openImport();
                    }}
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span className="action-label-full">
                      {route.kind === 'code' ? t.importCode : t.importNotes}
                    </span>
                    <span className="action-label-short">{t.importShort}</span>
                  </button>
                </div>
              </div>
            </section>
            <section className="library-section" aria-busy={librariesLoading}>
              <div className="library-toolbar">
                <label className="search-input">
                  <Search size={17} />
                  <input
                    aria-label={route.kind === 'code' ? '查找项目' : '查找笔记库'}
                    placeholder={t.searchPlaceholder}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  {query && (
                    <button aria-label="清空搜索" onClick={() => setQuery('')}>
                      <X size={14} />
                    </button>
                  )}
                </label>
                <span className="sort-label">
                  {t.recentUpdated} <ChevronDown size={14} />
                </span>
              </div>
              {librariesLoading && !visibleLibraries.length ? (
                <div className="home-library-loading" role="status">
                  <span>正在打开资料库…</span>
                  <div className="home-library-skeleton" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </div>
                </div>
              ) : visibleLibraries.length ? (
                <>
                  <div className="library-grid">
                    {(activeLibraries.length > 0 ? activeLibraries : visibleLibraries).map(
                      (library, i) => (
                        <LibraryCard
                          key={library.id}
                          library={library}
                          index={i}
                          open={() => setRouteTo(library.kind, library.id)}
                          remove={() => requestDelete(library)}
                          disabled={busy || isRefreshing || !!progress}
                        />
                      ),
                    )}
                    <button
                      className="add-card"
                      disabled={!localMode && offline}
                      onClick={() => openImport()}
                    >
                      <span>
                        <Plus size={22} />
                      </span>
                      <strong>添加{route.kind === 'code' ? '项目' : '笔记库'}</strong>
                    </button>
                  </div>

                  {activeLibraries.length > 0 && emptyLibraries.length > 0 && (
                    <div className="empty-libs-fold">
                      <button
                        type="button"
                        className="empty-libs-fold-toggle"
                        onClick={() => setShowEmptyLibs(!showEmptyLibs)}
                      >
                        <span>空库 / 未同步目录 ({emptyLibraries.length})</span>
                        {showEmptyLibs ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>
                      {showEmptyLibs && (
                        <div className="library-grid folded-grid">
                          {emptyLibraries.map((library, i) => (
                            <LibraryCard
                              key={library.id}
                              library={library}
                              index={i}
                              open={() => setRouteTo(library.kind, library.id)}
                              remove={() => requestDelete(library)}
                              disabled={busy || isRefreshing || !!progress}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="empty-library">
                  <div className="empty-icon">
                    {route.kind === 'code' ? <FolderOpen size={34} /> : <BookOpen size={34} />}
                  </div>
                  <h3>
                    {query ? '没有匹配的内容' : route.kind === 'code' ? '暂无项目' : '暂无笔记'}
                  </h3>
                  <p>
                    {query
                      ? '换一个关键词试试看。'
                      : route.kind === 'code'
                        ? localMode
                          ? '导入 ZIP 项目或源码，在本机离线阅读。'
                          : '导入 ZIP 项目或 Markdown 文件，或打开示例项目。'
                        : localMode
                          ? '导入 Markdown、文本或 ZIP，在本机离线阅读。'
                          : '设置云端同步，或直接导入 Markdown / ZIP 笔记。'}
                  </p>
                  {!storeEdition && !query && (
                    <div className="empty-buttons">
                      <button
                        className="button primary"
                        disabled={!localMode && offline}
                        onClick={() =>
                          localMode
                            ? openImport()
                            : setModal(route.kind === 'code' ? 'import' : 'connect')
                        }
                      >
                        {localMode ? (
                          <UploadCloud size={17} />
                        ) : route.kind === 'code' ? (
                          <UploadCloud size={17} />
                        ) : (
                          <Link2 size={17} />
                        )}{' '}
                        {localMode
                          ? '导入到本机'
                          : route.kind === 'code'
                            ? '导入第一个项目'
                            : '设置云端同步'}
                      </button>
                      {!localMode && (
                        <button
                          className="button text"
                          disabled={busy || offline}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await api('/demo', { method: 'POST' });
                              await refresh(true);
                              notify('已添加示例');
                            } catch (e) {
                              handleError(e);
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          先看看示例 <ArrowRight size={16} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {!!localArchives.length && (
                <details className="local-library-archives">
                  <summary>仅本机保留 ({localArchives.length})</summary>
                  <p>这些项目已从云端移除，本机存档和批注仍保留。</p>
                  <div className="library-grid" role="region" aria-label="仅本机保留的项目">
                    {localArchives.map((library, index) => (
                      <LibraryCard
                        key={library.id}
                        library={library}
                        index={index}
                        open={() => setRouteTo(library.kind, library.id)}
                        remove={() => requestDelete(library)}
                        disabled={busy || isRefreshing || !!progress}
                      />
                    ))}
                  </div>
                </details>
              )}
            </section>
          </div>
        )}
        <div className="reader-layout" hidden={!route.id}>
          <aside
            id="project-file-tree"
            aria-label="项目目录"
            className={`file-panel ${showTree ? 'open' : ''}`}
          >
            <div className="panel-title">
              <button
                className="icon-button reader-back"
                aria-label="返回项目列表"
                title="返回项目列表"
                onClick={() => setRouteTo(route.kind)}
              >
                <ArrowLeft size={18} />
              </button>
              <span title={manifest?.library.name}>
                <FolderOpen size={17} />
                <span className="directory-project-name">
                  {manifest?.library.name || '项目目录'}
                </span>
              </span>
              {currentFile && (
                <button
                  className="icon-button"
                  aria-label="定位当前文件"
                  title="定位当前文件"
                  onClick={() => {
                    setFileFilter('');
                    if (isImageFile(currentFile.path)) setNotesOnly(false);
                    setLocateFile((value) => value + 1);
                  }}
                >
                  <LocateFixed size={17} />
                </button>
              )}
              <button
                className="icon-button mobile-only"
                aria-label="关闭目录"
                onClick={() => setShowTree(false)}
              >
                <X size={17} />
              </button>
            </div>
            <label className="file-filter">
              <Search size={14} />
              <input
                aria-label="筛选文件"
                placeholder="快速找文件…"
                value={fileFilter}
                onChange={(e) => setFileFilter(e.target.value)}
              />
            </label>
            {manifest?.library.kind === 'notes' && assetFiles.length > 0 && (
              <div className="tree-filter-pills">
                <button
                  type="button"
                  className={`tree-pill ${notesOnly ? 'active' : ''}`}
                  onClick={() => setNotesOnly(true)}
                >
                  笔记 ({noteFiles.length})
                </button>
                <button
                  type="button"
                  className={`tree-pill ${!notesOnly ? 'active' : ''}`}
                  onClick={() => setNotesOnly(false)}
                >
                  全部 ({manifest.files.length})
                </button>
              </div>
            )}
            <button
              className="file-graph-entry"
              disabled={!manifest || manifest.library.id !== route.id}
              onClick={() => {
                setShowTree(false);
                setShowGraph(true);
              }}
            >
              <GitBranch size={16} />
              文件知识图谱
            </button>
            <div className="tree">
              {tree.length ? (
                <Tree
                  key={manifest?.library.id}
                  nodes={tree}
                  active={route.file}
                  locate={locateFile}
                  onOpen={openFile}
                  onImport={(directory) => openImport(directory)}
                  importDisabled={(!localMode && offline) || busy}
                  deleteDisabled={
                    localMode ||
                    busy ||
                    isRefreshing ||
                    !!progress ||
                    manifest?.library.id !== route.id
                  }
                  onDelete={(path) => {
                    const file = manifest?.files.find((entry) => entry.path === path);
                    if (manifest && file) requestDelete(manifest.library, file);
                  }}
                  reveal={!!fileFilter.trim()}
                />
              ) : (
                <p className="muted tree-empty">
                  {projectError
                    ? '目录读取失败，可在右侧重试'
                    : manifest
                      ? '还没有文件'
                      : '正在读取目录…'}
                </p>
              )}
            </div>
            <div className="file-panel-bottom">
              <span>
                {manifest?.library.kind === 'notes'
                  ? `${noteFiles.length} 篇笔记${assetFiles.length > 0 ? ` · ${assetFiles.length} 附件` : ''}`
                  : `${manifest?.files.length || 0} 个文件`}
              </span>
              {!storeEdition && manifest?.library.kind === 'notes' && (
                <button
                  title={localMode ? '连接自建服务器' : '设置云端同步'}
                  aria-label={localMode ? '连接同步服务器' : '设置云端同步'}
                  className="icon-button"
                  disabled={!localMode && offline}
                  onClick={() => {
                    if (localMode) void connectCloud();
                    else {
                      setToken('');
                      setModal('connect');
                    }
                  }}
                >
                  <Link2 size={16} />
                </button>
              )}
              <button
                className="icon-button"
                aria-label="更新项目内容"
                title="导入文件到当前项目"
                disabled={(!localMode && offline) || !manifest}
                onClick={() => {
                  openImport();
                }}
              >
                <UploadCloud size={16} />
              </button>
              <button
                className="icon-button"
                aria-label="删除项目"
                title="删除整个项目"
                disabled={
                  !manifest ||
                  manifest.library.id !== route.id ||
                  busy ||
                  isRefreshing ||
                  !!progress
                }
                onClick={() => manifest && requestDelete(manifest.library)}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </aside>
          {showTree && <div className="tree-scrim" onClick={() => setShowTree(false)} />}
          <section className="document">
            <MobileReaderToolbar
              path={route.file}
              libraryName={manifest?.library.name}
              directoryOpen={showTree}
              isMarkdown={isMarkdown}
              wrap={wrap}
              refreshing={isRefreshing}
              localMode={localMode}
              offline={offline}
              progress={progress}
              offlineSaved={offlineSaved}
              hasManifest={!!manifest}
              home={() => setRouteTo(route.kind)}
              directory={() => setShowTree(true)}
              focus={enterFocus}
              dark={dark}
              themeMenuOpen={themeMenuOpen}
              chooseTheme={() => setThemeMenuOpen(true)}
              synchronize={() => void synchronize()}
              search={() => setShowSearch(true)}
              toggleWrap={() => setWrap(!wrap)}
              outline={() => setShowOutline(true)}
              saveOffline={() => void saveOffline()}
              account={() => setModal('account')}
              share={() => void shareCurrentFile()}
              canShare={!!currentFile?.isText}
            />
            <div className="document-toolbar">
              <button
                className="icon-button mobile-only"
                aria-label="打开目录"
                onClick={() => setShowTree(true)}
              >
                <Menu size={19} />
              </button>
              <div className="document-name">
                {isMarkdown ? <FileText size={16} /> : <FileCode2 size={16} />}
                <h1>{route.file?.split('/').pop() || '选择文件开始阅读'}</h1>
              </div>
              <div className="document-tools">
                <button
                  className="icon-button"
                  aria-label="分享原文件"
                  title="分享原文件"
                  disabled={!currentFile?.isText}
                  onClick={() => void shareCurrentFile()}
                >
                  <Share2 size={17} />
                </button>
                <button
                  className="icon-button"
                  aria-label="专注阅读"
                  title="专注阅读"
                  onClick={enterFocus}
                >
                  <Maximize2 size={17} />
                </button>
                <button
                  className={`icon-button ${showSearch ? 'toggled' : ''}`}
                  aria-label="搜索项目内容"
                  onClick={() => setShowSearch(!showSearch)}
                >
                  <Search size={17} />
                </button>
                {!isMarkdown && (
                  <button
                    className={`icon-button ${wrap ? 'toggled' : ''}`}
                    aria-label="自动换行"
                    aria-pressed={wrap}
                    title="自动换行"
                    onClick={() => setWrap(!wrap)}
                  >
                    <WrapText size={18} />
                  </button>
                )}
                <button
                  className={`icon-button ${showOutline ? 'toggled' : ''}`}
                  aria-label="文件大纲"
                  title="文件大纲"
                  onClick={() => setShowOutline(!showOutline)}
                >
                  <Layers3 size={17} />
                </button>
                <button
                  aria-label={
                    progress || (offlineSaved ? '已保存离线' : localMode ? '本机存储' : '保存离线')
                  }
                  title={
                    localMode
                      ? '资料库保存在本机'
                      : offlineSaved
                        ? '已保存离线'
                        : '保存整个项目供离线阅读'
                  }
                  className={`button compact ${offlineSaved ? 'saved' : ''}`}
                  disabled={(localMode ? false : offline) || !!progress || !manifest}
                  onClick={() => void saveOffline()}
                >
                  {progress ? (
                    <LoaderCircle className="spin" size={15} />
                  ) : offlineSaved ? (
                    <Check size={15} />
                  ) : (
                    <ArrowDownToLine size={15} />
                  )}
                  <span>
                    {progress ||
                      (offlineSaved ? '已保存离线' : localMode ? '本机存储' : '保存离线')}
                  </span>
                </button>
              </div>
            </div>
            {showSearch && (
              <div className="project-search">
                <form onSubmit={performSearch}>
                  <Search size={17} />
                  <input
                    autoFocus
                    aria-label="项目内全文搜索"
                    placeholder="搜索整个项目的内容…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <button className="button primary compact" disabled={searchBusy || !query.trim()}>
                    {searchBusy ? '搜索中' : '搜索'}
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="关闭搜索"
                    onClick={() => setShowSearch(false)}
                  >
                    <X size={17} />
                  </button>
                </form>
                {results && (
                  <div className="search-results">
                    {results.length ? (
                      results.map((result, i) => (
                        <button key={i} onClick={() => openFile(result.path, result.line)}>
                          <span>
                            {result.path}
                            <small>第 {result.line} 行</small>
                          </span>
                          <code>{result.snippet}</code>
                        </button>
                      ))
                    ) : (
                      <p>没有找到匹配内容。</p>
                    )}
                  </div>
                )}
              </div>
            )}
            <div className="document-body">
              <ReaderWorkspace
                key={user.id}
                reimport={() => openImport()}
                user={user}
                manifest={manifest}
                projectError={projectError}
                retryProject={() => void loadManifest()}
                libraryKind={route.kind}
                libraryId={route.id}
                deletedLibraryId={deletedLibraryId}
                deletedFile={deletedFile}
                path={route.file}
                line={route.line}
                heading={route.heading}
                jump={jump}
                theme={theme}
                setTheme={setTheme}
                wrap={wrap}
                offline={offline}
                navigate={setRouteTo}
                notify={notify}
                onOutline={setOutline}
                handleError={handleError}
                connect={() => {
                  setToken('');
                  setModal('connect');
                }}
              />
              {showOutline && (
                <aside className="outline">
                  <div className="panel-title">
                    {isMarkdown ? '本页目录' : '符号速览'}
                    <button
                      className="icon-button"
                      aria-label="关闭大纲"
                      onClick={() => setShowOutline(false)}
                    >
                      <X size={15} />
                    </button>
                  </div>
                  {isMarkdown ? (
                    outline.length ? (
                      outline.map((item) => (
                        <button
                          key={item.line}
                          className="heading-item"
                          style={{ paddingLeft: 12 + ((item.level || 1) - 1) * 10 }}
                          onClick={() => openFile(route.file!, item.line)}
                        >
                          {item.name}
                        </button>
                      ))
                    ) : (
                      <p className="outline-hint">当前笔记没有标题。</p>
                    )
                  ) : (
                    <>
                      <p className="outline-hint">按文本识别，仅供快速定位</p>
                      {outline.map((item) => (
                        <button key={item.line} onClick={() => openFile(route.file!, item.line)}>
                          {item.name}
                          <small>{item.line}</small>
                        </button>
                      ))}
                      {!outline.length && (
                        <p className="outline-hint">当前文件暂无可识别的符号。</p>
                      )}
                    </>
                  )}
                </aside>
              )}
            </div>
            <footer className="document-status">
              <span>{route.file || '只读空间'}</span>
              <div>
                <span>{currentFile ? formatBytes(currentFile.size) : ''}</span>
                <span>UTF-8</span>
                <span>
                  <ShieldCheck size={12} />{' '}
                  {manifest?.library.kind === 'notes' ? '原文保护' : '只读'}
                </span>
              </div>
            </footer>
          </section>
        </div>
      </PageMain>
      {focused && route.id && (
        <button
          className="reader-focus-exit"
          onClick={() => setFocused(false)}
          aria-label="退出专注阅读"
        >
          <Minimize2 size={17} />
          <span>退出专注</span>
        </button>
      )}
      <nav className="mobile-nav" aria-label={lang === 'en' ? 'Mobile navigation' : '移动端导航'}>
        <button
          className={!qiqiHomeOpen && route.kind === 'notes' ? 'active' : ''}
          aria-current={!qiqiHomeOpen && route.kind === 'notes' ? 'page' : undefined}
          onClick={() => {
            window.dispatchEvent(new Event('codesip:close-qiqi'));
            setRouteTo('notes');
          }}
        >
          <BookOpen size={20} />
          {t.notesShort}
        </button>
        <button
          className={!qiqiHomeOpen && route.kind === 'code' ? 'active' : ''}
          aria-current={!qiqiHomeOpen && route.kind === 'code' ? 'page' : undefined}
          onClick={() => {
            window.dispatchEvent(new Event('codesip:close-qiqi'));
            setRouteTo('code');
          }}
        >
          <Code2 size={20} />
          {t.codeShort}
        </button>
        {!storeEdition && (
          <button
            className={qiqiHomeOpen ? 'active' : ''}
            aria-label="打开阅读助手"
            aria-haspopup="dialog"
            onClick={openQiqi}
          >
            <MessageCircle size={20} />
            {t.assistant}
          </button>
        )}
      </nav>
      {!storeEdition && (
        <QiqiHost
          key={user.id}
          userId={user.id}
          reading={!!route.id && !!route.file}
          bottomControls={
            !route.id ? 'navigation' : focused ? 'focus' : isMarkdown ? 'document' : undefined
          }
          notify={notify}
        />
      )}
      {themeMenuOpen &&
        createPortal(
          <ReadingThemeMenu
            theme={theme}
            select={setTheme}
            lang={lang}
            wallpaper={wallpaper}
            customPhoto={customWallpaper}
            onSelectPreset={selectWallpaperPreset}
            onSelectNone={selectWallpaperNone}
            onSelectCustom={selectWallpaperCustom}
            onUploadCustom={uploadCustomWallpaper}
            onRemoveCustom={removeCustomWallpaper}
            onUpdateSettings={updateWallpaperSettings}
            close={() => setThemeMenuOpen(false)}
          />,
          document.body,
        )}
      {showGraph && manifest && manifest.library.id === route.id && (
        <Suspense fallback={<DialogLoading close={() => setShowGraph(false)} />}>
          <FileGraph
            key={`${user.id}:${manifest.library.id}:${manifest.library.revision}`}
            user={user}
            manifest={manifest}
            current={route.file}
            openFile={openFile}
            close={() => setShowGraph(false)}
          />
        </Suspense>
      )}
      {sharing && (
        <Suspense fallback={<DialogLoading close={() => setSharing(undefined)} />}>
          <FileShareDialog request={sharing} close={() => setSharing(undefined)} />
        </Suspense>
      )}
      {ImportDialog && modal === 'import' && (
        <Suspense fallback={<DialogLoading close={() => setModal(null)} />}>
          <ImportDialog
            key={importRequest.nonce}
            request={importRequest}
            libraries={libraries}
            close={() => setModal(null)}
            working={setBusy}
            imported={finishImport}
            refresh={() => refresh(true)}
          />
        </Suspense>
      )}
      {modal === 'local-import' && localMode && (
        <Suspense fallback={<DialogLoading close={() => setModal(null)} />}>
          <LocalImportDialog
            key={localImportRequest.nonce}
            user={user}
            kind={localImportRequest.kind}
            libraries={libraries}
            target={localImportRequest.target}
            directory={localImportRequest.directory}
            file={localImportRequest.file}
            close={() => setModal(null)}
            imported={finishLocalImport}
          />
        </Suspense>
      )}
      {LanSyncDialog && modal === 'lan' && (
        <Suspense fallback={<DialogLoading close={() => setModal(null)} />}>
          <LanSyncDialog
            user={user}
            libraries={libraries}
            close={() => setModal(null)}
            notify={notify}
            onSynced={() => {
              void refresh(true);
              void latestLoadManifest.current();
            }}
          />
        </Suspense>
      )}
      {!storeEdition && modal === 'connect' && !localMode && (
        <Modal
          title="设置云端同步"
          close={() => {
            if (busy) return;
            setModal(null);
            setToken('');
          }}
        >
          <p className="modal-intro">电脑上传笔记到 CodeSip 服务，手机从服务端读取。</p>
          <div
            className="sync-route"
            role="img"
            aria-label="同步路径：电脑 Obsidian → CodeSip 服务端 → 手机阅读"
          >
            <div>
              <Laptop size={21} />
              <strong>电脑</strong>
              <small>Obsidian</small>
            </div>
            <ArrowRight size={16} aria-hidden="true" />
            <div>
              <Cloud size={21} />
              <strong>服务端</strong>
              <small>CodeSip</small>
            </div>
            <ArrowRight size={16} aria-hidden="true" />
            <div>
              <Smartphone size={21} />
              <strong>手机</strong>
              <small>阅读副本</small>
            </div>
          </div>
          <p className="sync-setup-hint">Obsidian 运行时上传；电脑关机后，已上传的笔记仍可阅读。</p>
          {syncLibrary ? (
            <p className="sync-destination">
              同步到：<strong>{syncLibrary.name}</strong>
            </p>
          ) : (
            <label className="field">
              新笔记库名称
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="我的学习笔记"
              />
            </label>
          )}
          <ol className="connect-steps">
            <li>
              <span>1</span>
              <div>
                <strong>在电脑安装插件</strong>
                <p>
                  下载后解压，把 codesip-sync 文件夹放进笔记库的 .obsidian/plugins，重新加载
                  Obsidian 并启用。
                </p>
                <a className="button secondary compact" href="/codesip-obsidian.zip" download>
                  <Download size={15} />
                  下载 CodeSip 插件
                </a>
              </div>
            </li>
            <li>
              <span>2</span>
              <div>
                <strong>生成并复制连接信息</strong>
                <p>在电脑的 CodeSip Sync 设置中粘贴，选择笔记目录，再点击「同步到 CodeSip」。</p>
                {token ? (
                  <>
                    <textarea
                      className="connection-token"
                      aria-label="Obsidian 连接信息"
                      value={token}
                      readOnly
                      rows={4}
                    />
                    <button
                      className="button primary compact"
                      onClick={() =>
                        navigator.clipboard
                          .writeText(token)
                          .then(() => notify('连接信息已复制'))
                          .catch(() => notify('请手动选中并复制连接信息'))
                      }
                    >
                      <Copy size={15} />
                      复制连接信息
                    </button>
                  </>
                ) : (
                  <button
                    className="button primary compact"
                    disabled={busy || offline}
                    onClick={() => void connect()}
                  >
                    {busy ? <LoaderCircle className="spin" size={15} /> : <Link2 size={15} />}
                    生成连接信息
                  </button>
                )}
              </div>
            </li>
          </ol>
          {token && syncLibrary && (
            <button
              className="button secondary compact"
              onClick={() => {
                setModal(null);
                setRouteTo('notes', syncLibrary.id);
              }}
            >
              打开笔记库
            </button>
          )}
          {syncLibrary && (
            <button
              className="button text danger"
              disabled={offline || busy}
              onClick={async () => {
                try {
                  await api(`/libraries/${syncLibrary.id}/token`, { method: 'DELETE' });
                  setToken('');
                  notify('已撤销此笔记库的插件连接');
                } catch (e) {
                  handleError(e);
                }
              }}
            >
              撤销此笔记库的连接
            </button>
          )}
          <p className="form-hint">
            重新生成会让旧连接失效。连接信息含上传凭据，请仅粘贴到你自己的插件中。
          </p>
        </Modal>
      )}
      {modal === 'delete' && deleteTarget && (
        <Modal
          title={deleteTarget.file ? '删除文件' : '删除项目'}
          close={() => !busy && setModal(null)}
        >
          <div className="delete-target">
            <small>
              {deleteTarget.file
                ? deleteTarget.library.name
                : `${deleteTarget.library.fileCount} 个文件 · ${formatBytes(deleteTarget.library.totalBytes)}`}
            </small>
            <strong>{deleteTarget.file?.path || deleteTarget.library.name}</strong>
          </div>
          <p className="modal-intro">
            {deleteTarget.file
              ? '删除 CodeSip 中的这份文件和本机离线副本，批注与编辑版保留。电脑原文件仍在，再次同步或导入时可能重新出现。'
              : '删除整个项目及本机离线副本，项目内的批注和编辑版也会删除。电脑原文件保留，已有插件连接会失效。'}
          </p>
          {deleteError && (
            <p className="delete-feedback" role="alert">
              {deleteError}
            </p>
          )}
          <div className="modal-buttons">
            <button className="button secondary" disabled={busy} onClick={() => setModal(null)}>
              取消
            </button>
            <button
              className="button danger-fill"
              disabled={busy}
              onClick={() => void removeSelected()}
            >
              {busy ? '删除中…' : deleteTarget.file ? '确认删除文件' : '确认删除项目'}
            </button>
          </div>
        </Modal>
      )}
      {AccountDialog && modal === 'account' && user && (
        <Suspense fallback={<DialogLoading close={() => setModal(null)} />}>
          <AccountDialog
            user={user}
            offline={offline}
            localOnly={localMode}
            connectCloud={connectCloud}
            close={() => setModal(null)}
            logout={() => logoutLocal({ remote: !offline })}
            notify={notify}
          />
        </Suspense>
      )}
      {modal === 'settings' && (
        <SystemSettingsDialog
          close={() => setModal(null)}
          theme={theme}
          setTheme={setTheme}
          wallpaper={wallpaper}
          customPhoto={customWallpaper}
          onSelectPreset={selectWallpaperPreset}
          onSelectNone={selectWallpaperNone}
          onSelectCustom={selectWallpaperCustom}
          onUploadCustom={uploadCustomWallpaper}
          onRemoveCustom={removeCustomWallpaper}
          onUpdateWallpaper={updateWallpaperSettings}
          lang={lang}
          setLang={setLang}
          notesCount={
            libraries.filter((library) => (localMode || !library.localOnly) && library.kind === 'notes').length
          }
          codeCount={
            libraries.filter((library) => (localMode || !library.localOnly) && library.kind === 'code').length
          }
          localMode={localMode}
          storeEdition={storeEdition}
        />
      )}
      {toast}
    </div>
  );
}
