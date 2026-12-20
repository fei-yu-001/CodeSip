import {
  Activity,
  Check,
  Cloud,
  Database,
  Download,
  HardDrive,
  Palette,
  RotateCcw,
  Server,
  ShieldCheck,
} from 'lucide-react';
import type { Capabilities } from '../capabilities';
import { defaultTheme, themeVars, wallpapers, type ThemeSettings } from '../theme';

interface Props {
  capabilities: Capabilities;
  theme: ThemeSettings;
  onThemeChange: (theme: ThemeSettings) => void;
  onOpenWorkshop: () => void;
}

export default function SettingsPage({ capabilities, theme, onThemeChange, onOpenWorkshop }: Props) {
  const wallpaper = wallpapers.find((item) => item.url === theme.wallpaper);
  const dataPlane = capabilities.deploy_mode === 'self_hosted';

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">
            <span className="eyebrow-dot" />
            偏好与部署
          </span>
          <h1>设置</h1>
          <p className="page-sub">主题工坊、部署模式与运维探针入口。</p>
        </div>
        <span className="pill neutral">{capabilities.deploy_mode}</span>
      </header>

      <section className="panel theme-panel">
        <header className="panel-head">
          <div>
            <h2>主题壁纸工坊</h2>
            <p className="panel-sub">外框模糊、纸纹透明度与代码块皮肤。</p>
          </div>
          <button className="primary-button" onClick={onOpenWorkshop}>
            <Palette size={15} />
            <span>打开主题工坊</span>
          </button>
        </header>
        <div className="theme-summary">
          <div className="theme-preview" style={themeVars(theme)}>
            <div className="theme-preview-wallpaper" aria-hidden="true" />
            <div className="theme-preview-frame">
              <span className="theme-preview-side" />
              <div className="theme-preview-card">
                <span className="theme-preview-title">素笺暖白</span>
                <span className="theme-preview-line" />
                <span className="theme-preview-line short" />
                <span className="theme-preview-code" />
              </div>
            </div>
          </div>
          <div className="theme-details">
            <dl className="profile-meta">
              <div>
                <dt>当前壁纸</dt>
                <dd>{wallpaper?.label ?? '自定义'}</dd>
              </div>
              <div>
                <dt>外框模糊</dt>
                <dd>{theme.blur}px</dd>
              </div>
              <div>
                <dt>纸纹强度</dt>
                <dd>{Math.round(theme.grain * 100)}%</dd>
              </div>
              <div>
                <dt>代码块皮肤</dt>
                <dd>{theme.codeSkin === 'obsidian' ? '黑曜石' : '素笺浅纸'}</dd>
              </div>
            </dl>
            <button className="ghost-button" onClick={() => onThemeChange(defaultTheme)}>
              <RotateCcw size={14} />
              <span>恢复默认主题</span>
            </button>
          </div>
        </div>
      </section>

      <section className="mode-compare">
        <article className={`panel mode-option ${dataPlane ? 'active' : ''}`}>
          <header>
            <span className="mode-option-icon">
              <Cloud size={17} />
            </span>
            <span className={`pill ${!dataPlane ? 'ok' : 'neutral'}`}>
              {!dataPlane ? '当前模式' : '官方公网'}
            </span>
          </header>
          <h3>官方控制面</h3>
          <p>零笔记、零代码正文、零目录树；只做设备配对、模型路由与主题同步。</p>
          <ul>
            <li>
              <Check size={13} />
              设备配对与吊销
            </li>
            <li>
              <Check size={13} />
              AI 路由与 Prompt 下发
            </li>
            <li>
              <Check size={13} />
              不保存笔记数据
            </li>
          </ul>
        </article>
        <article className={`panel mode-option ${dataPlane ? 'active' : ''}`}>
          <header>
            <span className="mode-option-icon">
              <Server size={17} />
            </span>
            <span className={`pill ${dataPlane ? 'ok' : 'neutral'}`}>
              {dataPlane ? '当前模式' : '自部署'}
            </span>
          </header>
          <h3>开源自部署工作台</h3>
          <p>同一套前端产物，连接自己的服务器后自动解锁密文块库与完整阅读数据面。</p>
          <ul>
            <li>
              <Check size={13} />
              密文块增量同步
            </li>
            <li>
              <Check size={13} />
              内存 Vault 阅读与冲突仲裁
            </li>
            <li>
              <Check size={13} />
              零知识外链分享
            </li>
          </ul>
        </article>
      </section>

      <section className="panel">
        <header className="panel-head">
          <div>
            <h2>部署与运维</h2>
            <p className="panel-sub">运行时能力来自 GET /api/v1/system/capabilities。</p>
          </div>
          <span className="pill neutral">{capabilities.demo ? '演示数据' : '后端接口'}</span>
        </header>
        <div className="probe-grid">
          <div className="probe-item">
            <span className="probe-icon">
              <ShieldCheck size={16} />
            </span>
            <div>
              <span className="metric-label">部署模式</span>
              <strong>{capabilities.deploy_mode}</strong>
            </div>
          </div>
          <div className="probe-item">
            <span className="probe-icon">
              <Database size={16} />
            </span>
            <div>
              <span className="metric-label">存储驱动</span>
              <strong>{capabilities.storage}</strong>
            </div>
          </div>
          <div className="probe-item">
            <span className="probe-icon">
              <HardDrive size={16} />
            </span>
            <div>
              <span className="metric-label">版本</span>
              <strong>{capabilities.version}</strong>
            </div>
          </div>
          <div className="probe-item">
            <span className="probe-icon">
              <Activity size={16} />
            </span>
            <div>
              <span className="metric-label">数据来源</span>
              <strong>{capabilities.demo ? '本地演示数据' : '后端能力接口'}</strong>
            </div>
          </div>
        </div>
        <div className="settings-actions">
          <button className="ghost-button" disabled title="原型阶段尚未接入真实导出接口">
            <Download size={14} />
            <span>全量导出 (.zip)</span>
          </button>
          <span className="metric-hint">
            原型尚未接入全量导出与真实运维探针；自部署模式下可追加健康检查与加密块统计。
          </span>
        </div>
      </section>
    </div>
  );
}
