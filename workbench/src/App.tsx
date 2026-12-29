import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFocusLayer, useMediaQuery } from '../../shared/ui/focusLayer';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Command,
  Home,
  Lock,
  Menu,
  Monitor,
  Palette,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Unlock,
  Zap,
} from 'lucide-react';
import { loadCapabilities, type Capabilities } from './capabilities';
import { navigate, useRoute } from './router';
import { defaultTheme, themeVars, type ThemeSettings } from './theme';
import ThemeWorkshop from './ThemeWorkshop';
import CommandPalette, { type CommandItem } from './CommandPalette';
import { useVault } from './useVault';
import { loadDemoVault, type DecryptedNotePayload, type DemoVault } from './demoVault';
import { conflicts as demoConflicts } from './demo';
import type { DecryptedNote } from './pages/Reader';
import Overview from './pages/Overview';
import Devices from './pages/Devices';
import AiHub from './pages/AiHub';
import SettingsPage from './pages/Settings';

const Reader = lazy(() => import('./pages/Reader'));
const Conflicts = lazy(() => import('./pages/Conflicts'));
const Share = lazy(() => import('./pages/Share'));

interface NavItem {
  path: string;
  label: string;
  hint: string;
  icon: typeof Home;
  badge?: number;
  visible: (capabilities: Capabilities) => boolean;
}

function BrandBookGlyph() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3.5 5.75C3.5 4.78 4.28 4 5.25 4H9.2C10.55 4 11.72 4.77 12 5.95C12.28 4.77 13.45 4 14.8 4H18.75C19.72 4 20.5 4.78 20.5 5.75V17.4C20.5 18.23 19.83 18.9 19 18.9H14.5C13.38 18.9 12.42 19.52 12 20.35C11.58 19.52 10.62 18.9 9.5 18.9H5C4.17 18.9 3.5 18.23 3.5 17.4V5.75Z"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
      <path d="M12 5.95V20.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path
        d="M15.1 9.75L17.2 11.45L15.1 13.15"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function App() {
  const path = useRoute();
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [theme, setTheme] = useState<ThemeSettings>(defaultTheme);
  const [workshopOpen, setWorkshopOpen] = useState(true);
  const [mobileWorkshopOpen, setMobileWorkshopOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const isMobileSidebarViewport = useMediaQuery('(max-width: 1023px)');
  const isMobileWorkshopViewport = useMediaQuery('(max-width: 1240px)');
  const sidebarDrawerModal = sidebarOpen && isMobileSidebarViewport;
  const mobileWorkshopModal = mobileWorkshopOpen && isMobileWorkshopViewport;
  const [folderOpen, setFolderOpen] = useState(true);
  const [resolvedConflicts, setResolvedConflicts] = useState<string[]>([]);
  const [demoVault, setDemoVault] = useState<DemoVault | null>(null);
  const [decryptedNotes, setDecryptedNotes] = useState<DecryptedNote[]>([]);
  const { vault, unlocked } = useVault();

  useEffect(() => {
    void loadCapabilities().then(setCapabilities);
  }, []);

  useEffect(() => {
    if (!capabilities?.modules.reader) return;
    let cancelled = false;
    void loadDemoVault().then((data) => {
      if (!cancelled) setDemoVault(data);
    });
    return () => {
      cancelled = true;
    };
  }, [capabilities]);

  useEffect(() => {
    if (!unlocked || !demoVault) {
      setDecryptedNotes([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const decoder = new TextDecoder();
        const opened: DecryptedNote[] = [];
        for (const sealed of demoVault.notes) {
          const plain = await vault.decrypt(sealed.blob);
          const meta = JSON.parse(decoder.decode(plain)) as DecryptedNotePayload;
          opened.push({ id: sealed.id, slug: sealed.slug, ...meta });
        }
        if (!cancelled) setDecryptedNotes(opened);
      } catch {
        if (!cancelled) setDecryptedNotes([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [unlocked, demoVault, vault]);

  useEffect(() => {
    setSidebarOpen(false);
  }, [path]);

  useFocusLayer({
    active: sidebarDrawerModal,
    containerRef: sidebarRef,
    modal: true,
    onEscape: () => setSidebarOpen(false),
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((value) => !value);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const noteId = useMemo(() => {
    const match = /^\/reader\/([^/]+)$/.exec(path);
    return match ? decodeURIComponent(match[1]) : undefined;
  }, [path]);

  const pendingConflictCount = demoConflicts.filter(
    (item) => !resolvedConflicts.includes(item.id),
  ).length;

  const navItems: NavItem[] = useMemo(
    () => [
      {
        path: '/overview',
        label: '概览',
        hint: '同步健康、设备状态与最近活动',
        icon: Home,
        visible: () => true,
      },
      {
        path: '/reader',
        label: '阅读库',
        hint: '解锁内存 Vault，阅读加密笔记',
        icon: BookOpen,
        visible: (c) => c.modules.reader,
      },
      {
        path: '/conflicts',
        label: '冲突仲裁',
        hint: '双栏 Diff 仲裁与游标收敛',
        icon: Zap,
        badge: pendingConflictCount > 0 ? pendingConflictCount : undefined,
        visible: (c) => c.modules.conflicts,
      },
      {
        path: '/ai-hub',
        label: 'AI 智能体',
        hint: '模型路由、Prompt 配置与用量',
        icon: Sparkles,
        visible: (c) => c.modules.ai_hub,
      },
      {
        path: '/devices',
        label: '设备与安全',
        hint: '配对码、设备矩阵与远程吊销',
        icon: Monitor,
        visible: (c) => c.modules.devices,
      },
      {
        path: '/settings',
        label: '偏好与部署',
        hint: '主题摘要、部署模式与运维探针',
        icon: SettingsIcon,
        visible: () => true,
      },
    ],
    [pendingConflictCount],
  );

  const activeNote = useMemo(() => {
    if (decryptedNotes.length === 0) return undefined;
    return (
      decryptedNotes.find((note) => note.id === noteId || note.slug === noteId) ??
      decryptedNotes[0]
    );
  }, [decryptedNotes, noteId]);

  const folders = useMemo(
    () =>
      decryptedNotes.reduce<Record<string, DecryptedNote[]>>((groups, note) => {
        (groups[note.folder] ??= []).push(note);
        return groups;
      }, {}),
    [decryptedNotes],
  );

  if (!capabilities) {
    return (
      <div className="boot" style={themeVars(theme)}>
        <span className="boot-mark">
          <Sparkles size={18} />
        </span>
        <span>正在连接工作台…</span>
      </div>
    );
  }

  if (path.startsWith('/s/')) {
    return (
      <div className="app-frame share-frame" style={themeVars(theme)}>
        <div className="wallpaper" aria-hidden="true" />
        {capabilities.modules.share ? (
          <Suspense
            fallback={
              <section className="panel">
                <p className="metric-hint">正在加载模块…</p>
              </section>
            }
          >
            <Share token={path.slice(3)} />
          </Suspense>
        ) : (
          <section className="panel unavailable share-unavailable">
            <span className="unavailable-icon">
              <ShieldCheck size={22} />
            </span>
            <h2>当前部署模式未启用外链分享</h2>
            <p>官方控制面不保存快照密文，分享入口已按能力接口隐藏。</p>
            <button className="primary-button" onClick={() => navigate('/overview')}>
              回到概览
            </button>
          </section>
        )}
      </div>
    );
  }

  const visibleNav = navItems.filter((item) => item.visible(capabilities));
  const activeItem = visibleNav.find((item) =>
    item.path === '/reader' ? path.startsWith('/reader') : item.path === path,
  );
  const dataPlane = capabilities.deploy_mode === 'self_hosted';
  const isReaderRoute = path.startsWith('/reader') && capabilities.modules.reader;

  const openWorkshop = () => {
    setWorkshopOpen(true);
    setMobileWorkshopOpen(true);
  };

  let content: ReactNode;
  if (path === '/overview' || path === '/') {
    content = (
      <Overview
        capabilities={capabilities}
        onOpenReader={() => navigate('/reader')}
        onOpenWorkshop={openWorkshop}
        onOpenDevices={() => navigate('/devices')}
      />
    );
  } else if (path === '/devices' && capabilities.modules.devices) {
    content = <Devices />;
  } else if (path === '/ai-hub' && capabilities.modules.ai_hub) {
    content = <AiHub />;
  } else if (isReaderRoute) {
    content = (
      <Reader
        vault={vault}
        demo={demoVault}
        unlocked={unlocked}
        notes={decryptedNotes}
        noteId={noteId}
        onSelectNote={(slug) => navigate(`/reader/${slug}`)}
      />
    );
  } else if (path === '/conflicts' && capabilities.modules.conflicts) {
    content = (
      <Conflicts
        resolved={resolvedConflicts}
        onResolve={(id) =>
          setResolvedConflicts((current) => (current.includes(id) ? current : [...current, id]))
        }
      />
    );
  } else if (path === '/settings') {
    content = (
      <SettingsPage
        capabilities={capabilities}
        theme={theme}
        onThemeChange={setTheme}
        onOpenWorkshop={openWorkshop}
      />
    );
  } else {
    content = (
      <section className="panel unavailable">
        <span className="unavailable-icon">
          <ShieldCheck size={22} />
        </span>
        <h2>当前部署模式未启用这个模块</h2>
        <p>
          运行模式为 <code>{capabilities.deploy_mode}</code>，数据面入口按能力接口自动隐藏。
        </p>
        <button className="primary-button" onClick={() => navigate('/overview')}>
          回到概览
        </button>
      </section>
    );
  }

  const commands: CommandItem[] = [
    ...visibleNav.map((item) => ({
      id: `nav-${item.path}`,
      label: item.label,
      hint: item.hint,
      icon: item.icon,
      run: () => navigate(item.path),
    })),
    ...decryptedNotes.map((note) => ({
      id: `note-${note.slug}`,
      label: note.title,
      hint: `${note.breadcrumb.join(' / ')} · ${note.updated}`,
      icon: BookOpen,
      run: () => navigate(`/reader/${note.slug}`),
    })),
    {
      id: 'action-workshop',
      label: workshopOpen ? '收起右侧壁纸与主题面板' : '展开右侧壁纸与主题面板',
      hint: '壁纸、外框模糊、纸面肌理与代码块皮肤',
      icon: Palette,
      run: () => {
        setWorkshopOpen((value) => !value);
        setMobileWorkshopOpen((value) => !value);
      },
    },
  ];
  if (capabilities.modules.reader) {
    commands.push({
      id: 'action-vault',
      label: unlocked ? '锁定 E2EE 内存 Vault' : '前往解锁 E2EE 内存 Vault',
      hint: unlocked ? '立即清空内存中的明文与数据密钥' : '进入阅读库输入主口令',
      icon: unlocked ? Lock : Unlock,
      run: () => (unlocked ? vault.lock() : navigate('/reader')),
    });
  }

  const previewTitle = activeNote?.title ?? 'MaixCAM INT8 量化部署';

  return (
    <div className="app-frame" style={themeVars(theme)}>
      <div className="wallpaper" aria-hidden="true" />
      <div className={`shell ${workshopOpen ? 'with-workshop' : ''}`}>
        <aside
          ref={sidebarRef}
          id="workbench-sidebar"
          className={`sidebar glass ${sidebarOpen ? 'open' : ''}`}
          role={sidebarDrawerModal ? 'dialog' : undefined}
          aria-modal={sidebarDrawerModal || undefined}
          aria-label={sidebarDrawerModal ? '工作台导航' : undefined}
          tabIndex={sidebarDrawerModal ? -1 : undefined}
        >
          <button
            type="button"
            className="brand"
            onClick={() => navigate('/overview')}
            aria-label="回到概览"
          >
            <span className="brand-mark">
              <BrandBookGlyph />
            </span>
            <span className="brand-copy">
              <strong>素笺·代码本</strong>
              <span>
                {dataPlane ? 'Web 控制台' : '官方控制面'} · {capabilities.version}
              </span>
            </span>
          </button>

          <button
            type="button"
            className="search-trigger"
            onClick={() => setPaletteOpen(true)}
            aria-label="搜索笔记与命令"
          >
            <Search size={14} />
            <span className="search-kbd">
              <Command size={11} />K
            </span>
            <span className="search-placeholder">搜索笔记、命令…</span>
          </button>

          <div className="sidebar-scroll">
            <nav className="nav" aria-label="工作台主导航">
              <span className="nav-label">工作台</span>
              {visibleNav.map((item) => {
                const Icon = item.icon;
                const active = activeItem?.path === item.path;
                return (
                  <button
                    key={item.path}
                    type="button"
                    className={`nav-item ${active ? 'active' : ''}`}
                    onClick={() => navigate(item.path)}
                  >
                    <Icon size={16} strokeWidth={1.75} />
                    <span className="nav-text">{item.label}</span>
                    {typeof item.badge === 'number' && (
                      <span className="nav-badge" aria-label={`${item.badge} 项待仲裁`}>
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {capabilities.modules.reader && (
              <section className="sidebar-notes" aria-label="笔记目录">
                <span className="nav-label">笔记目录</span>
                {unlocked && decryptedNotes.length > 0 ? (
                  Object.entries(folders).map(([folder, items]) => (
                    <div key={folder} className="sidebar-folder">
                      <button
                        type="button"
                        className="sidebar-folder-toggle"
                        onClick={() => setFolderOpen((value) => !value)}
                        aria-expanded={folderOpen}
                      >
                        {folderOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <span>{folder}</span>
                      </button>
                      {folderOpen && (
                        <ul className="sidebar-note-list">
                          {items.map((note) => {
                            const selected = isReaderRoute && activeNote?.id === note.id;
                            return (
                              <li key={note.id}>
                                <button
                                  type="button"
                                  className={`sidebar-note-item ${selected ? 'active' : ''}`}
                                  onClick={() => navigate(`/reader/${note.slug}`)}
                                >
                                  {note.title}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  ))
                ) : (
                  <button
                    type="button"
                    className="sidebar-locked-hint"
                    onClick={() => navigate('/reader')}
                  >
                    <Lock size={12} />
                    <span>解锁 Vault 后显示加密目录</span>
                  </button>
                )}
              </section>
            )}
          </div>

          <div className="sidebar-foot">
            {capabilities.modules.reader ? (
              <button
                type="button"
                className={`vault-pill ${unlocked ? 'unlocked' : ''}`}
                onClick={() => (unlocked ? vault.lock() : navigate('/reader'))}
                title={unlocked ? '点击锁定并清空内存明文' : '点击前往解锁 Vault'}
              >
                <span className={`vault-dot ${unlocked ? 'ok' : ''}`} aria-hidden="true" />
                <span>{unlocked ? 'E2EE 内存已解锁' : 'E2EE 内存已锁定'}</span>
              </button>
            ) : (
              <div className="vault-pill control-only">
                <span className="vault-dot ok" aria-hidden="true" />
                <span>官方控制面 · 零笔记落库</span>
              </div>
            )}
          </div>
        </aside>

        {sidebarOpen && (
          <button
            type="button"
            className="scrim"
            tabIndex={-1}
            aria-hidden="true"
            data-focus-layer-backdrop="true"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        <div className="canvas-wrap">
          <div className="canvas-floating-tools">
            <button
              type="button"
              className="icon-button menu-button"
              onClick={() => setSidebarOpen(true)}
              aria-label="打开导航"
              aria-controls="workbench-sidebar"
              aria-expanded={sidebarOpen}
            >
              <Menu size={17} />
            </button>
            <button
              type="button"
              className={`icon-button workshop-toggle ${workshopOpen ? 'docked-open' : ''}`}
              onClick={() => {
                setWorkshopOpen((value) => !value);
                setMobileWorkshopOpen((value) => !value);
              }}
              aria-label={
                (isMobileWorkshopViewport ? mobileWorkshopOpen : workshopOpen)
                  ? '收起壁纸与多端主题面板'
                  : '展开壁纸与多端主题面板'
              }
              aria-expanded={isMobileWorkshopViewport ? mobileWorkshopOpen : workshopOpen}
              title="壁纸与多端主题"
            >
              <Palette size={16} />
            </button>
          </div>

          <main className={`canvas ${isReaderRoute && unlocked ? 'canvas-reader' : ''}`}>
            <Suspense
              fallback={
                <section className="panel">
                  <p className="metric-hint">正在加载模块…</p>
                </section>
              }
            >
              {content}
            </Suspense>
          </main>
        </div>

        {workshopOpen && (
          <div className="workshop-slot">
            <ThemeWorkshop
              theme={theme}
              previewTitle={previewTitle}
              docked={true}
              onChange={setTheme}
            />
          </div>
        )}
      </div>

      {mobileWorkshopOpen && (
        <div className="mobile-workshop-layer">
          <button
            type="button"
            className="mobile-workshop-backdrop"
            tabIndex={-1}
            aria-hidden="true"
            data-focus-layer-backdrop="true"
            onClick={() => setMobileWorkshopOpen(false)}
          />
          <ThemeWorkshop
            theme={theme}
            previewTitle={previewTitle}
            docked={false}
            overlayActive={mobileWorkshopModal}
            onChange={setTheme}
            onClose={() => setMobileWorkshopOpen(false)}
          />
        </div>
      )}

      <CommandPalette open={paletteOpen} items={commands} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
