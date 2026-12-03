export function StartupView() {
  return (
    <main className="startup" aria-label="CodeSip 正在启动">
      <div className="startup-content">
        <img className="startup-art" src="/art/reading-desk.webp" width="640" height="391" alt="" />
        <div className="startup-wordmark">CodeSip</div>
        <p className="startup-status" role="status">
          正在打开阅读空间…
        </p>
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
