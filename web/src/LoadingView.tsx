import StartupUpdate from './StartupUpdate';
import Modal from './Modal';

export function StartupView() {
  return (
    <main className="startup" aria-label="CodeSip 正在启动">
      <div className="startup-frame">
        <div className="startup-content">
          <div className="startup-brand">
            <img src="/icon.svg" width="38" height="38" alt="" />
            <span>CodeSip</span>
          </div>
          <div className="startup-copy">
            <span className="startup-eyebrow">阅读空间</span>
            <h1 className="startup-wordmark">接着，读下去。</h1>
            <p className="startup-status">正在打开你的阅读空间。</p>
          </div>
          <StartupUpdate />
        </div>
        <div className="startup-scene">
          <img
            className="startup-art"
            src="/art/notes-study.webp"
            width="1440"
            height="1080"
            alt=""
            fetchPriority="high"
            decoding="async"
          />
        </div>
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
