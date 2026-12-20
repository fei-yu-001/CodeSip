import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  BookOpen,
  Bot,
  ChevronDown,
  Command,
  GitCompare,
  LayoutDashboard,
  Lock,
  Menu,
  MonitorSmartphone,
  Palette,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Unlock,
} from 'lucide-react';
import { loadCapabilities, type Capabilities } from './capabilities';
import { navigate, useRoute } from './router';
import { defaultTheme, themeVars, type ThemeSettings } from './theme';
import ThemeWorkshop from './ThemeWorkshop';
import CommandPalette, { type CommandItem } from './CommandPalette';
import { useVault } from './useVault';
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
  icon: typeof LayoutDashboard;
  group: 'workbench' | 'data';
  visible: (capabilities: Capabilities) => boolean;
}

const navItems: NavItem[] = [
  {
    path: '/overview',
    label: '概览',
    hint: '同步健康、设备状态与最近活动',
    icon: LayoutDashboard,
    group: 'workbench',
    visible: () => true,
  },
  {
    path: '/devices',
    label: '设备',
    hint: '配对码、设备矩阵与远程吊销',
    icon: MonitorSmartphone,
    group: 'workbench',
    visible: (c) => c.modules.devices,
  },
  {
    path: '/ai-hub',
    label: 'AI 中枢',
    hint: '模型路由、Prompt 配置与用量',
    icon: Bot,
    group: 'workbench',
    visible: (c) => c.modules.ai_hub,
  },
  {
    path: '/reader',
    label: '阅读器',
    hint: '解锁内存 Vault，阅读加密笔记',
    icon: BookOpen,
    group: 'data',
    visible: (c) => c.modules.reader,
  },
  {
    path: '/conflicts',
    label: '冲突',
    hint: '双栏 Diff 仲裁与游标收敛',
    icon: GitCompare,
    group: 'data',
    visible: (c) => c.modules.conflicts,
  },
  {
    path: '/settings',
    label: '设置',
    hint: '主题壁纸、部署模式与运维探针',
    icon: SettingsIcon,
    group: 'workbench',
    visible: () => true,
  },
];

function pageTitle(path: string): string {
  if (path.startsWith('/reader')) return '阅读器';
  const match = navItems.find((item) => item.path === path);
  return match ? match.label : '概览';
}

export default function App() {
  const path = useRoute();
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [theme, setTheme] = useState<ThemeSettings>(defaultTheme);
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { vault, unlocked } = useVault();

  useEffect(() => {
    void loadCapabilities().then(setCapabilities);
  }, []);
  useEffect(() => {
    setSidebarOpen(false);
  }, [path]);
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
  const workbenchNav = visibleNav.filter((item) => item.group === 'workbench');
  const dataNav = visibleNav.filter((item) => item.group === 'data');

  let content: ReactNode;
  if (path === '/overview' || path === '/') {
    content = (
      <Overview
        capabilities={capabilities}
        onOpenReader={() => navigate('/reader')}
        onOpenWorkshop={() => setWorkshopOpen(true)}
        onOpenDevices={() => navigate('/devices')}
      />
    );
  } else if (path === '/devices' && capabilities.modules.devices) {
    content = <Devices />;
  } else if (path === '/ai-hub' && capabilities.modules.ai_hub) {
    content = <AiHub />;
  } else if (path.startsWith('/reader') && capabilities.modules.reader) {
    content = (
      <Reader
        vault={vault}
        unlocked={unlocked}
        noteId={noteId}
        onSelectNote={(id) => navigate(`/reader/${id}`)}
      />
    );
  } else if (path === '/conflicts' && capabilities.modules.conflicts) {
    content = <Conflicts />;
  } else if (path === '/settings') {
    content = (
      <SettingsPage
        capabilities={capabilities}
        theme={theme}
        onThemeChange={setTheme}
        onOpenWorkshop={() => setWorkshopOpen(true)}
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
          运行模式为
          <code>{capabilities.deploy_mode}</code>，数据面入口按能力接口自动隐藏。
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
    {
      id: 'action-workshop',
      label: '打开主题工坊',
      hint: '壁纸、外框模糊、纸纹与代码块皮肤',
      icon: Palette,
      run: () => setWorkshopOpen(true),
    },
  ];
  if (capabilities.modules.reader) {
    commands.push({
      id: 'action-vault',
      label: unlocked ? '锁定 Vault' : '前往解锁 Vault',
      hint: unlocked ? '立即清空内存中的明文与数据密钥' : '进入阅读器输入主口令',
      icon: unlocked ? Lock : Unlock,
      run: () => (unlocked ? vault.lock() : navigate('/reader')),
    });
  }

  const renderNav = (items: NavItem[]) =>
    items.map((item) => {
      const Icon = item.icon;
      return (
        <button
          key={item.path}
          className={`nav-item ${activeItem?.path === item.path ? 'active' : ''}`}
          onClick={() => navigate(item.path)}
        >
          <Icon size={17} />
          <span>{item.label}</span>
        </button>
      );
    });

  return (
    <div className="app-frame" style={themeVars(theme)}>
      <div className="wallpaper" aria-hidden="true" />
      <div className="shell">
        <aside className={`sidebar glass ${sidebarOpen ? 'open' : ''}`}>
          <div className="brand">
            <span className="brand-mark">
              <img src="/icon.svg" width={24} height={24} alt="" />
            </span>
            <span className="brand-copy">
              <strong>CodeSip</strong>
              <span>素笺代码本</span>
            </span>
          </div>

          <div className="workspace-chip">
            <span className="workspace-avatar">CS</span>
            <span className="workspace-copy">
              <strong>{dataPlane ? '自部署工作区' : '官方控制面'}</strong>
              <span>{capabilities.demo ? '本地演示数据' : capabilities.storage}</span>
            </span>
            <ChevronDown size={15} />
          </div>

          <button className="search-trigger" onClick={() => setPaletteOpen(true)}>
            <Search size={15} />
            <span>搜索或跳转</span>
            <kbd>
              <Command size={11} />K
            </kbd>
          </button>

          <nav className="nav">
            <span className="nav-label">工作台</span>
            {renderNav(workbenchNav)}
            {dataNav.length > 0 && (
              <>
                <span className="nav-label">数据面</span>
                {renderNav(dataNav)}
              </>
            )}
          </nav>

          <div className="sidebar-foot">
            {capabilities.modules.reader && (
              <button
                className={`vault-card ${unlocked ? 'unlocked' : ''}`}
                onClick={() => (unlocked ? vault.lock() : navigate('/reader'))}
                title={unlocked ? '点击锁定并清空内存明文' : '前往阅读器解锁'}
              >
                <span className="vault-icon">
                  {unlocked ? <Unlock size={15} /> : <Lock size={15} />}
                </span>
                <span className="vault-copy">
                  <strong>{unlocked ? 'Vault 已解锁' : 'Vault 已锁定'}</strong>
                  <span>{unlocked ? '明文仅驻留内存' : '主口令解封数据密钥'}</span>
                </span>
              </button>
            )}
            <div className="mode-card">
              <span className={`mode-dot ${dataPlane ? 'ok' : ''}`} />
              <span>
                {dataPlane ? '自部署工作台' : '官方控制面'}
                {capabilities.demo ? ' · 演示' : ''}
              </span>
            </div>
          </div>
        </aside>
        {sidebarOpen && <button className="scrim" onClick={() => setSidebarOpen(false)} />}
        <div className="canvas-wrap">
          <header className="canvas-top">
            <button
              className="icon-button menu-button"
              onClick={() => setSidebarOpen(true)}
              aria-label="打开导航"
            >
              <Menu size={18} />
            </button>
            <div className="crumb">
              <span>工作台</span>
              <span className="crumb-sep">/</span>
              <strong>{pageTitle(path)}</strong>
            </div>
            <div className="top-actions">
              <span className={`top-chip ${dataPlane ? 'ok' : ''}`}>
                <ShieldCheck size={13} />
                <span>{dataPlane ? '端到端加密' : '零笔记落库'}</span>
              </span>
              <button className="icon-button" onClick={() => setPaletteOpen(true)} aria-label="命令面板">
                <Search size={17} />
              </button>
              <button
                className="icon-button"
                onClick={() => setWorkshopOpen(true)}
                aria-label="主题工坊"
              >
                <Palette size={17} />
              </button>
            </div>
          </header>
          <main className="canvas">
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
      </div>
      {workshopOpen && (
        <ThemeWorkshop theme={theme} onChange={setTheme} onClose={() => setWorkshopOpen(false)} />
      )}
      <CommandPalette open={paletteOpen} items={commands} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
