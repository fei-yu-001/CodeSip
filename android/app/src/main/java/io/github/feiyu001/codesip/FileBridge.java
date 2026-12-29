package io.github.feiyu001.codesip;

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

  public int version() {
    return allowed() ? 1 : 0;
  }

  public boolean events() {
    return allowed();
  }

  public String snapshot() {
    return reader && allowed() ? inbox.snapshot() : "{}";
  }

  public String read(String id, int offset) {
    return allowed() ? inbox.read(id, offset, !reader) : "";
  }

  public String pendingImport() {
    return !reader && allowed() ? inbox.pendingImport() : "";
  }

  public boolean acknowledgeImport(String id) {
    return !reader && allowed() && inbox.acknowledge(id);
  }

  public boolean openLibrary(String id) {
    if (!reader || !allowed() || !inbox.openLibrary(id)) return false;
    if (onOpenLibrary != null) onOpenLibrary.run();
    return true;
  }

  public boolean share(String id) {
    return reader && allowed() && inbox.share(id);
  }

  public boolean shareText(String request) {
    return !reader && allowed() && inbox.shareText(request);
  }

  public String shareStatus() {
    return allowed() ? inbox.shareStatus() : "";
  }

  public boolean saveText(String name, String encoded) {
    return allowed() && inbox.saveText(name, encoded);
  }

  public boolean close() {
    if (!reader || !allowed()) return false;
    if (onClose != null) onClose.run();
    return true;
  }
}
