package io.github.feiyu001.codesip;

import android.webkit.WebView;

final class PageState {
  private final WebView webView;
  private volatile String url = "";

  PageState(WebView webView) {
    this.webView = webView;
  }

  void set(String value) {
    url = value == null ? "" : value;
  }

  boolean trustedApp() {
    return AssetPolicy.trustedApp(url);
  }

  boolean trustedLocal() {
    return AssetPolicy.trustedLocal(url);
  }

  boolean trusted() {
    return trustedApp() || trustedLocal();
  }

  void dispatch(final String script) {
    webView.post(new Runnable() {
      @Override
      public void run() {
        if (!trusted()) return;
        try {
          webView.evaluateJavascript(script, null);
        } catch (RuntimeException ignored) {
        }
      }
    });
  }

  void notifyFilesChanged() {
    dispatch("window.dispatchEvent(new Event('codesip:files-changed'))");
  }

  void notifyActivity(final boolean active) {
    dispatch("window.__codesipActive=" + (active ? "true" : "false")
        + ";window.dispatchEvent(new Event('codesip:activity'))");
  }
}
