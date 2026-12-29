import {
  Bot,
  Cpu,
  KeyRound,
  Layers,
  Route,
  Server,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import { profiles } from '../demo';
import { ProgressBar } from '../../../shared/ui';

function UsageRing({ percent }: { percent: number }) {
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg className="usage-ring" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r={radius} className="usage-ring-track" />
      <circle
        cx="32"
        cy="32"
        r={radius}
        className="usage-ring-value"
        strokeDasharray={`${(percent / 100) * circumference} ${circumference}`}
      />
      <text x="32" y="36" textAnchor="middle">
        {percent}%
      </text>
    </svg>
  );
}

export default function AiHub() {
  const totalTokens = profiles.reduce((sum, item) => sum + item.tokens, 0);
  const totalQuota = profiles.reduce((sum, item) => sum + item.quota, 0);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">
            <span className="eyebrow-dot" />
            端侧直连 · 配置下发
          </span>
          <h1>AI 智能体</h1>
          <p className="page-sub">
            模型请求由端侧直连用户自己的渠道；这里只下发路由与 Prompt 配置，并接收脱敏用量计数。
          </p>
        </div>
        <span className="pill ok">密钥留在端侧</span>
      </header>

      <section className="stat-strip">
        <article className="panel stat-card">
          <span className="metric-icon tone-glacier">
            <Bot size={16} />
          </span>
          <div>
            <span className="metric-label">Agent Profiles</span>
            <strong>{profiles.length}</strong>
          </div>
        </article>
        <article className="panel stat-card">
          <span className="metric-icon tone-gold">
            <Zap size={16} />
          </span>
          <div>
            <span className="metric-label">本周期用量</span>
            <strong>{totalTokens.toLocaleString()}</strong>
          </div>
        </article>
        <article className="panel stat-card">
          <span className="metric-icon tone-green">
            <ShieldCheck size={16} />
          </span>
          <div>
            <span className="metric-label">总配额</span>
            <strong>{totalQuota.toLocaleString()}</strong>
          </div>
        </article>
      </section>

      <section className="panel-grid">
        {profiles.map((profile) => {
          const percent = Math.min(100, Math.round((profile.tokens / profile.quota) * 100));
          return (
            <article key={profile.id} className="panel profile-card">
              <header className="profile-head">
                <span className="profile-avatar">
                  <Sparkles size={18} />
                </span>
                <div className="profile-title">
                  <h2>{profile.name}</h2>
                  <span className="pill neutral">{profile.model}</span>
                </div>
                <UsageRing percent={percent} />
              </header>
              <p className="profile-route">
                <Route size={14} />
                <span>{profile.route}</span>
              </p>
              <dl className="profile-meta">
                <div>
                  <dt>Provider</dt>
                  <dd>{profile.provider}</dd>
                </div>
                <div>
                  <dt>本周期用量</dt>
                  <dd>
                    {profile.tokens.toLocaleString()} / {profile.quota.toLocaleString()} tokens
                  </dd>
                </div>
              </dl>
              <ProgressBar
                className="usage-bar"
                value={percent}
                aria-label={`用量 ${percent}%`}
              />
            </article>
          );
        })}
      </section>

      <section className="panel">
        <header className="panel-head">
          <div>
            <h2>Provider 池</h2>
            <p className="panel-sub">
              控制面只保存渠道名称、基址与路由策略，不会把密钥写入数据库或日志。
            </p>
          </div>
          <span className="pill neutral">BYOK</span>
        </header>
        <div className="provider-grid">
          <article className="provider-card">
            <span className="provider-icon">
              <Server size={17} />
            </span>
            <strong>自备渠道</strong>
            <span>OpenAI 兼容接口，端侧直连</span>
          </article>
          <article className="provider-card">
            <span className="provider-icon">
              <KeyRound size={17} />
            </span>
            <strong>密钥隔离</strong>
            <span>API Key 仅存本机安全存储</span>
          </article>
          <article className="provider-card">
            <span className="provider-icon">
              <Cpu size={17} />
            </span>
            <strong>只读上下文</strong>
            <span>内置工具需用户确认后执行</span>
          </article>
          <article className="provider-card">
            <span className="provider-icon">
              <Layers size={17} />
            </span>
            <strong>用量脱敏</strong>
            <span>仅上报 Token 计数与速率护栏</span>
          </article>
        </div>
      </section>
    </div>
  );
}
