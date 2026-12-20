import { useState } from 'react';
import { CheckCircle2, GitCompare, GitMerge, ShieldCheck, X } from 'lucide-react';
import { conflicts } from '../demo';

export default function Conflicts() {
  const [resolved, setResolved] = useState<string[]>([]);
  const pending = conflicts.filter((item) => !resolved.includes(item.id));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">
            <span className="eyebrow-dot" />
            并发冲突仲裁
          </span>
          <h1>冲突</h1>
          <p className="page-sub">
            同一篇笔记在两台设备离线修改后上线会进入冲突队列；选择保留一侧或合并后写入新游标。
          </p>
        </div>
        <span className={`pill ${pending.length === 0 ? 'ok' : 'warn'}`}>
          {pending.length === 0 ? '已全部处理' : `${pending.length} 条待仲裁`}
        </span>
      </header>

      {pending.length === 0 && (
        <section className="panel unavailable">
          <span className="unavailable-icon ok">
            <CheckCircle2 size={22} />
          </span>
          <h2>冲突角标已归零</h2>
          <p>演示数据里的冲突已处理完毕，游标收敛。</p>
        </section>
      )}

      {pending.map((item) => (
        <section key={item.id} className="panel conflict-card">
          <header className="panel-head">
            <div>
              <h2>
                <GitCompare size={17} /> {item.note}
              </h2>
              <p className="panel-sub">{item.when} · 双端离线修改同一段内容</p>
            </div>
            <span className="pill warn">待仲裁</span>
          </header>
          <p className="conflict-base">
            <span className="metric-label">共同基线</span>
            <code>{item.base}</code>
          </p>
          <div className="diff-grid">
            <div className="diff-col diff-add">
              <header>
                <span className="diff-side">
                  <span className="status-dot ok" />
                  本机
                </span>
                <span className="diff-tag">+1</span>
              </header>
              <div className="diff-body">
                <span className="diff-line-no">1</span>
                <p className="diff-line add">{item.left}</p>
              </div>
            </div>
            <div className="diff-col diff-del">
              <header>
                <span className="diff-side">
                  <span className="status-dot" />
                  另一端
                </span>
                <span className="diff-tag">-1</span>
              </header>
              <div className="diff-body">
                <span className="diff-line-no">1</span>
                <p className="diff-line del">{item.right}</p>
              </div>
            </div>
          </div>
          <div className="conflict-actions">
            <button
              className="primary-button"
              onClick={() => setResolved((current) => [...current, item.id])}
            >
              <GitMerge size={15} />
              <span>保留本机并提交</span>
            </button>
            <button
              className="ghost-button"
              onClick={() => setResolved((current) => [...current, item.id])}
            >
              <X size={15} />
              <span>保留另一端</span>
            </button>
            <span className="conflict-hint">
              <ShieldCheck size={13} />
              合并结果写入新密文块，父版本指针保留在游标历史中
            </span>
          </div>
        </section>
      ))}
    </div>
  );
}
