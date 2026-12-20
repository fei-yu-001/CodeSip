import {
  Activity,
  ArrowUpRight,
  BookOpen,
  Database,
  GitCompare,
  HardDrive,
  MonitorSmartphone,
  Palette,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import type { Capabilities } from '../capabilities';
import { conflicts, devices, notes, profiles } from '../demo';

interface Props {
  capabilities: Capabilities;
  onOpenReader: () => void;
  onOpenWorkshop: () => void;
  onOpenDevices: () => void;
}

interface Metric {
  label: string;
  value: string;
  hint: string;
  icon: LucideIcon;
  tone: 'glacier' | 'green' | 'pink' | 'gold';
  meter?: number;
}

export default function Overview({
  capabilities,
  onOpenReader,
  onOpenWorkshop,
  onOpenDevices,
}: Props) {
  const dataPlane = capabilities.deploy_mode === 'self_hosted';
  const activeDevices = devices.filter((device) => device.active).length;
  const usedTokens = profiles.reduce((sum, item) => sum + item.tokens, 0);
  const totalQuota = profiles.reduce((sum, item) => sum + item.quota, 0);

  const metrics: Metric[] = dataPlane
    ? [
        {
          label: '同步游标',
          value: '128',
          hint: '最近合并 09:14 · 已收敛',
          icon: Activity,
          tone: 'glacier',
          meter: 82,
        },
        {
          label: '活跃设备',
          value: String(activeDevices),
          hint: `共 ${devices.length} 台已登记`,
          icon: MonitorSmartphone,
          tone: 'green',
          meter: 66,
        },
        {
          label: '去重率',
          value: '37%',
          hint: '单用户域确定性块 ID',
          icon: Database,
          tone: 'gold',
          meter: 37,
        },
        {
          label: '存储占用',
          value: '86 MB',
          hint: capabilities.storage,
          icon: HardDrive,
          tone: 'pink',
          meter: 54,
        },
      ]
    : [
        {
          label: '已配对设备',
          value: String(activeDevices),
          hint: `共 ${devices.length} 台已登记`,
          icon: MonitorSmartphone,
          tone: 'glacier',
          meter: 66,
        },
        {
          label: '配置版本',
          value: 'v12',
          hint: 'AI 与主题配置下发',
          icon: Sparkles,
          tone: 'gold',
          meter: 60,
        },
        {
          label: '待处理冲突',
          value: '0',
          hint: '公网控制面不保存正文',
          icon: GitCompare,
          tone: 'green',
          meter: 0,
        },
        {
          label: '笔记数据落库',
          value: '0 B',
          hint: '官方服务器零笔记、零代码正文',
          icon: ShieldCheck,
          tone: 'pink',
          meter: 0,
        },
      ];

  return (
    <div className="page">
      <section className="hero-panel">
        <div className="hero-copy">
          <span className="eyebrow">
            <span className="eyebrow-dot" />
            {dataPlane ? '自部署数据面已解锁' : '官方公网控制面'}
          </span>
          <h1>把阅读留在本机，把同步交给自己的服务器。</h1>
          <p>
            {dataPlane
              ? '同步游标、密文块库与外链分享都在你的服务器上；明文只在本机内存解锁。'
              : '只负责设备配对、模型路由与主题配置，不保存任何笔记正文与代码内容。'}
          </p>
          <div className="hero-actions">
            {capabilities.modules.reader && (
              <button className="primary-button" onClick={onOpenReader}>
                <BookOpen size={15} />
                <span>进入阅读库</span>
              </button>
            )}
            <button className="ghost-button" onClick={onOpenWorkshop}>
              <Palette size={15} />
              <span>壁纸与主题</span>
            </button>
            <button className="ghost-button" onClick={onOpenDevices}>
              <MonitorSmartphone size={15} />
              <span>设备配对</span>
            </button>
          </div>
        </div>
        <div className="hero-visual" aria-hidden="true">
          <div className="hero-card hero-card-back">
            <span className="hero-card-line" />
            <span className="hero-card-line short" />
            <span className="hero-card-line" />
          </div>
          <div className="hero-card hero-card-front">
            <div className="hero-card-head">
              <span className="hero-card-icon">
                <ShieldCheck size={15} />
              </span>
              <span>{dataPlane ? 'AES-256-GCM' : 'ZERO KNOWLEDGE'}</span>
            </div>
            <strong>{dataPlane ? '密文块已就绪' : '正文零落库'}</strong>
            <div className="hero-card-bars">
              <span style={{ width: '78%' }} />
              <span style={{ width: '54%' }} />
              <span style={{ width: '66%' }} />
            </div>
            <div className="hero-card-foot">
              <span className="status-dot" />
              <span>{dataPlane ? 'Vault 等待解锁' : '仅同步配置'}</span>
            </div>
          </div>
          <div className="hero-ring" />
        </div>
      </section>

      <section className="metric-grid">
        {metrics.map((metric) => {
          const Icon = metric.icon;
          return (
            <article key={metric.label} className={`panel metric tone-${metric.tone}`}>
              <div className="metric-top">
                <span className="metric-icon">
                  <Icon size={16} />
                </span>
                <span className="metric-label">{metric.label}</span>
              </div>
              <strong className="metric-value">{metric.value}</strong>
              <span className="metric-hint">{metric.hint}</span>
              {typeof metric.meter === 'number' && (
                <span className="metric-meter">
                  <span style={{ width: `${metric.meter}%` }} />
                </span>
              )}
            </article>
          );
        })}
      </section>

      <section className="dashboard-grid">
        <article className="panel sync-panel">
          <header className="panel-head">
            <div>
              <h2>同步健康</h2>
              <p className="panel-sub">本机优先，手动同步；游标推进后自动收敛冲突。</p>
            </div>
            <span className={`pill ${dataPlane ? 'ok' : 'neutral'}`}>
              {dataPlane ? '数据面在线' : '控制面模式'}
            </span>
          </header>
          <div className="sync-overview">
            <div className="sync-gauge">
              <span className="sync-gauge-value">{dataPlane ? '128' : 'v12'}</span>
              <span className="sync-gauge-label">{dataPlane ? '当前游标' : '配置版本'}</span>
            </div>
            <div className="sync-steps">
              <div className="sync-step done">
                <span className="sync-step-dot" />
                <div>
                  <strong>本机草稿</strong>
                  <span>{notes.length} 篇演示笔记 · 加密存储</span>
                </div>
                <span className="sync-step-time">09:12</span>
              </div>
              <div className="sync-step done">
                <span className="sync-step-dot" />
                <div>
                  <strong>增量合并</strong>
                  <span>{dataPlane ? '游标 128 已推进' : '配置版本已下发'}</span>
                </div>
                <span className="sync-step-time">09:14</span>
              </div>
              <div className="sync-step">
                <span className="sync-step-dot" />
                <div>
                  <strong>{dataPlane ? '冲突仲裁' : '等待端侧拉取'}</strong>
                  <span>
                    {dataPlane ? `${conflicts.length} 条等待处理` : '设备下次联网自动更新'}
                  </span>
                </div>
                <span className="sync-step-time">待处理</span>
              </div>
            </div>
          </div>
          {dataPlane && (
            <div className="sync-storage">
              <div className="sync-storage-head">
                <span>密文块库占用</span>
                <strong>86 MB / 160 MB</strong>
              </div>
              <div className="sync-storage-bar">
                <span style={{ width: '54%' }} />
              </div>
              <div className="sync-storage-legend">
                <span>
                  <i className="legend-dot glacier" />
                  笔记块 42 MB
                </span>
                <span>
                  <i className="legend-dot green" />
                  附件 31 MB
                </span>
                <span>
                  <i className="legend-dot gold" />
                  快照 13 MB
                </span>
              </div>
            </div>
          )}
        </article>

        <article className="panel activity-panel">
          <header className="panel-head">
            <div>
              <h2>最近活动</h2>
              <p className="panel-sub">设备与配置的关键变更。</p>
            </div>
            <button className="text-button" onClick={onOpenDevices}>
              <span>设备</span>
              <ArrowUpRight size={14} />
            </button>
          </header>
          <ul className="activity-list">
            <li>
              <span className="activity-icon ok">
                <Activity size={15} />
              </span>
              <div className="activity-copy">
                <strong>书房电脑 · 同步游标推进到 128</strong>
                <span>增量合并完成，无新增冲突</span>
              </div>
              <time>09:14</time>
            </li>
            <li>
              <span className="activity-icon">
                <Sparkles size={15} />
              </span>
              <div className="activity-copy">
                <strong>斐哥的手机 · 拉取 AI 配置 v12</strong>
                <span>模型路由与 Prompt Profile 已更新</span>
              </div>
              <time>08:52</time>
            </li>
            {dataPlane && (
              <li>
                <span className="activity-icon warn">
                  <GitCompare size={15} />
                </span>
                <div className="activity-copy">
                  <strong>{conflicts.length} 条并发冲突等待仲裁</strong>
                  <span>{conflicts[0]?.note ?? '演示笔记'} · 双端离线修改</span>
                </div>
                <time>09:14</time>
              </li>
            )}
            <li>
              <span className="activity-icon">
                <ShieldCheck size={15} />
              </span>
              <div className="activity-copy">
                <strong>主题配置同步完成</strong>
                <span>外框模糊 24px · 纸纹 12%</span>
              </div>
              <time>昨天</time>
            </li>
          </ul>
          <div className="activity-foot">
            <span>本周期模型用量</span>
            <strong>
              {usedTokens.toLocaleString()} / {totalQuota.toLocaleString()} tokens
            </strong>
          </div>
        </article>
      </section>
    </div>
  );
}
