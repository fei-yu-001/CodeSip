package io.github.feiyu001.codesip;

import android.app.Application;

public final class CodeSipApplication extends Application {
  private final FileInbox inbox = new FileInbox();

  @Override
  public void onCreate() {
    super.onCreate();
    inbox.init(this);
    inbox.cleanup();
  }

  FileInbox inbox() {
    return inbox;
  }
}
