import { useEffect, useSyncExternalStore } from 'react';
import { ArrowUpRight, Check, Download, RefreshCw, WifiOff } from 'lucide-react';
import {
  applyAppUpdate,
  checkForUpdates,
  checkUpdatesOnHome,
  getUpdateState,
  subscribeUpdates,
} from './appUpdates';
import { isAppActive, onAppActivity } from './appActivity';
import { updateGuards } from './updateGuards';
import './updates.css';

export default function HomeUpdate({
  startup = false,
  autoApply = false,
  blocked = false,
}: {
  startup?: boolean;
  autoApply?: boolean;
  blocked?: boolean;
}) {
  const state = useSyncExternalStore(subscribeUpdates, getUpdateState);
  const { phase, downloaded, total, initialInstall, message } = state;
  const ready = phase === 'ready';
  const downloading = phase === 'downloading';
  const current = phase === 'current';
  const error = phase === 'error' || phase === 'offline';
  const determinate = downloading || ready || phase === 'applying';
  const percent =
    ready || phase === 'applying'
      ? 100
      : Math.min(99, Math.floor((downloaded / Math.max(1, total)) * 100));
  const busy = phase === 'checking' || downloading || phase === 'applying' || (startup && !error);
  useEffect(() => {
    checkUpdatesOnHome();
  }, []);
  useEffect(() => {
    if (!autoApply || blocked || !ready || !state.autoApply || initialInstall) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(timer);
      if (!isAppActive()) return;
      timer = setTimeout(() => {
        if (
          !isAppActive() ||
          !document.querySelector('.dashboard') ||
          document.querySelector('[role="dialog"], [aria-busy="true"]') ||
          document.activeElement?.matches('input, textarea, select, [contenteditable="true"]') ||
          updateGuards.reasons().length
        )
          return;
        applyAppUpdate();
      }, 1200);
    };
    const cancel = () => clearTimeout(timer);
    const activity = onAppActivity(schedule);
    document.addEventListener('pointerdown', cancel);
    document.addEventListener('keydown', cancel);
    document.addEventListener('pointerup', schedule);
    document.addEventListener('keyup', schedule);
    document.addEventListener('focusout', schedule);
    schedule();
    return () => {
      clearTimeout(timer);
      activity();
      document.removeEventListener('pointerdown', cancel);
      document.removeEventListener('keydown', cancel);
      document.removeEventListener('pointerup', schedule);
      document.removeEventListener('keyup', schedule);
      document.removeEventListener('focusout', schedule);
    };
  }, [autoApply, blocked, ready, state.autoApply, initialInstall]);
  const title = downloading
    ? initialInstall
      ? '正在准备离线阅读'
      : '正在准备新版本'
    : ready
      ? '新版已准备好'
      : phase === 'applying'
        ? '正在打开新版'
        : phase === 'checking'
          ? '正在检查更新'
          : phase === 'offline'
            ? '当前处于离线模式'
            : phase === 'error'
              ? initialInstall
                ? '离线资源暂未就绪'
                : '更新暂未完成'
              : startup
                ? '正在恢复阅读状态'
                : current
                  ? '阅读器已是最新版本'
                  : '阅读器已就绪';
  const detail =
    message ||
    (downloading
      ? '正在下载并校验资源，可以继续使用。'
      : ready
        ? state.autoApply && autoApply
          ? '首页空闲时自动更新，已保存内容会保留。'
          : '已保存的内容会保留，准备好后即可打开新版。'
        : phase === 'applying'
          ? '即将回到你的阅读空间。'
          : phase === 'checking'
            ? '发现新版后会自动准备。'
            : startup
              ? '正在打开你的阅读空间。'
              : phase === 'unsupported'
                ? '重新打开应用即可获取新版。'
                : '打开首页时自动检查，无需手动操作。');
  return (
    <section
      className={`home-update${startup ? ' startup-update' : ''}`}
      aria-label="应用更新"
      data-phase={phase}
    >
      <div className="home-update-icon" aria-hidden="true">
        {error ? (
          <WifiOff size={19} />
        ) : current ? (
          <Check size={20} />
        ) : busy ? (
          <Download size={19} />
        ) : (
          <RefreshCw size={19} />
        )}
      </div>
      <div className="home-update-body">
        <div className="home-update-heading">
          <strong role="status">{title}</strong>
          {determinate && (
            <span className="home-update-percent">
              {percent}
              <small>%</small>
            </span>
          )}
        </div>
        {(busy || determinate) && (
          <progress
            className="update-progress"
            aria-label="应用更新进度"
            max={100}
            {...(determinate ? { value: percent } : {})}
          />
        )}
        <p className="home-update-detail">{detail}</p>
      </div>
      {error && (
        <button className="home-update-action" onClick={() => void checkForUpdates(false)}>
          <RefreshCw size={16} />
          <span>重试更新</span>
        </button>
      )}
      {ready && (
        <button className="home-update-action" onClick={applyAppUpdate}>
          <ArrowUpRight size={17} />
          <span>重载更新</span>
        </button>
      )}
    </section>
  );
}
