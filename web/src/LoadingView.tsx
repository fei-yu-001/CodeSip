import StartupUpdate from './StartupUpdate';
import Modal from './Modal';

export function StartupView() {
  return (
    <main className="startup" aria-label="CodeSip 正在启动">
      <div className="startup-glow" aria-hidden="true" />
      <div className="startup-shell">
        <div className="startup-mark">
          <img src="/icon.png" width="84" height="84" alt="" />
        </div>
        <div className="startup-brand">
          <span>CodeSip</span>
        </div>
        <div className="startup-copy">
          <h1 className="startup-wordmark">代码与笔记，静心细读</h1>
          <p className="startup-status">正在准备阅读空间</p>
        </div>
        <div className="startup-loader" aria-hidden="true">
          <span className="startup-loader-bar" />
        </div>
        <StartupUpdate />
      </div>
    </main>
  );
}

export function ReaderLoading() {
  return (
    <div className="reader-loading" role="status">
      <div className="reader-loading-page" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <p>正在打开文件…</p>
    </div>
  );
}

export function DialogLoading({ close }: { close: () => void }) {
  return (
    <Modal title="正在打开" close={close}>
      <p role="status">正在准备操作面板…</p>
    </Modal>
  );
}
