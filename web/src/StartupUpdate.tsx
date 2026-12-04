import { useEffect, useSyncExternalStore } from 'react';
import { applyAppUpdate, continueStartup, getUpdateState, subscribeUpdates } from './appUpdates';
import { updateGuards } from './updateGuards';
export default function StartupUpdate() {
  const state = useSyncExternalStore(subscribeUpdates, getUpdateState);
  const { phase, downloaded, total } = state;
  const updating = !state.initialInstall && ['downloading', 'ready', 'applying'].includes(phase);
  const percent =
    phase === 'ready' || phase === 'applying'
      ? 100
      : Math.min(99, Math.floor((downloaded / Math.max(1, total)) * 100));
  useEffect(() => {
    if (!state.startup || phase !== 'ready' || state.initialInstall) return;
    if (updateGuards.reasons().length) continueStartup();
    else applyAppUpdate();
  }, [phase, state.startup, state.initialInstall]);
  if (!updating)
    return (
      <p className="startup-opening" role="status">
        正在打开阅读器…
      </p>
    );
  return (
    <section className="startup-update" aria-label="应用更新" data-phase={phase}>
      <div className="startup-update-body">
        <div className="startup-update-heading">
          <strong role="status">
            {phase === 'applying'
              ? '正在打开新版'
              : phase === 'ready'
                ? '新版已准备好'
                : '正在下载新版本'}
          </strong>
          <span>{percent}%</span>
        </div>
        <progress className="update-progress" aria-label="应用更新进度" value={percent} max={100} />
        <p className="startup-update-detail">
          {phase === 'applying'
            ? '已保存的内容和阅读位置会保留。'
            : '正在下载并校验资源，完成后自动打开。'}
        </p>
        {phase !== 'applying' && (
          <button className="startup-continue" onClick={continueStartup}>
            先进入阅读
          </button>
        )}
      </div>
    </section>
  );
}
