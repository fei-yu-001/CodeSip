package io.github.feiyu001.codesip;

import android.webkit.JavascriptInterface;

final class FileBridge {
  private final FileInbox inbox;
  private final PageState page;
  private final boolean reader;
  private final Runnable onOpenLibrary;
  private final Runnable onClose;

  FileBridge(FileInbox inbox, PageState page, boolean reader, Runnable onOpenLibrary,
      Runnable onClose) {
    this.inbox = inbox;
    this.page = page;
    this.reader = reader;
    this.onOpenLibrary = onOpenLibrary;
    this.onClose = onClose;
  }

  private boolean allowed() {
    // One surface class at a time: the external-file reader and the full app
    // never exchange a capability through a cross-class frame.
    return reader ? page.trustedLocal() : page.trustedApp();
  }

  @JavascriptInterface
  public int version() {
    return allowed() ? 1 : 0;
  }

  @JavascriptInterface
  public boolean events() {
    return allowed();
  }

  @JavascriptInterface
  public String snapshot() {
    return reader && allowed() ? inbox.snapshot() : "{}";
  }

  @JavascriptInterface
  public String read(String id, int offset) {
    return allowed() ? inbox.read(id, offset, !reader) : "";
  }

  @JavascriptInterface
  public String pendingImport() {
    return !reader && allowed() ? inbox.pendingImport() : "";
  }

  @JavascriptInterface
  public boolean acknowledgeImport(String id) {
    return !reader && allowed() && inbox.acknowledge(id);
  }

  @JavascriptInterface
  public boolean openLibrary(String id) {
    if (!reader || !allowed() || !inbox.openLibrary(id)) return false;
    if (onOpenLibrary != null) onOpenLibrary.run();
    return true;
  }

  @JavascriptInterface
  public boolean share(String id) {
    return reader && allowed() && inbox.share(id);
  }

  @JavascriptInterface
  public boolean shareText(String request) {
    return !reader && allowed() && inbox.shareText(request);
  }

  @JavascriptInterface
  public String shareStatus() {
    return allowed() ? inbox.shareStatus() : "";
  }

  @JavascriptInterface
  public boolean saveText(String name, String encoded) {
    return allowed() && inbox.saveText(name, encoded);
  }

  @JavascriptInterface
  public boolean close() {
    if (!reader || !allowed()) return false;
    if (onClose != null) onClose.run();
    return true;
  }
}
