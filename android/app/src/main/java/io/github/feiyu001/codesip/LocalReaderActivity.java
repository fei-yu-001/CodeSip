package io.github.feiyu001.codesip;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.JsPromptResult;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;

// Isolated read-only preview for files opened or shared from other apps. The
// page has no network and no app storage bridge; only the inbox bridge is bound.
public final class LocalReaderActivity extends Activity {
  private WebView webView;
  private PageState page;
  private BridgeRouter bridgeRouter;
  private FileInbox inbox;
  private boolean opened;

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    inbox = ((CodeSipApplication) getApplication()).inbox();
    webView = new WebView(this);
    page = new PageState(webView);
    WebSettings settings = webView.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(false);
    settings.setDatabaseEnabled(false);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    settings.setSupportZoom(false);
    settings.setBuiltInZoomControls(false);
    settings.setDisplayZoomControls(false);
    settings.setTextZoom(100);
    webView.setBackgroundColor(0xFFF8F6F0);
    webView.setWebViewClient(new AssetServer(this, page, false));
    bridgeRouter = new BridgeRouter(
        page,
        true,
        new FileBridge(inbox, page, true,
            () -> runOnUiThread(this::openLibrary),
            () -> runOnUiThread(this::finish)),
        null,
        null,
        null,
        null);
    webView.setWebChromeClient(new WebChromeClient() {
      @Override
      public boolean onJsPrompt(WebView view, String url, String message, String defaultValue,
          JsPromptResult result) {
        return bridgeRouter.onJsPrompt(url, message, result)
            || super.onJsPrompt(view, url, message, defaultValue, result);
      }
    });
    bridgeRouter.attachMessageListener(webView);
    setContentView(webView, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT));
    inbox.attachReader(page);
    handleIntent(getIntent());
    webView.loadUrl(AssetPolicy.ORIGIN + "/local-reader.html");
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    handleIntent(intent);
  }

  private void handleIntent(Intent intent) {
    if (intent == null) return;
    String action = intent.getAction();
    Uri uri = null;
    if (Intent.ACTION_VIEW.equals(action)) {
      uri = intent.getData();
    } else if (Intent.ACTION_SEND.equals(action)) {
      Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
      uri = stream != null ? stream : intent.getData();
    }
    if (uri != null) inbox.receive(uri);
  }

  private void openLibrary() {
    if (opened) return;
    opened = true;
    Intent intent = new Intent(this, MainActivity.class);
    intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    startActivity(intent);
    finish();
  }

  @Override
  protected void onResume() {
    super.onResume();
    webView.onResume();
    inbox.attachHost(this);
    page.notifyActivity(true);
  }

  @Override
  protected void onPause() {
    page.notifyActivity(false);
    webView.onPause();
    super.onPause();
  }

  @Override
  public void onBackPressed() {
    if (!opened) inbox.close();
    super.onBackPressed();
  }

  @Override
  protected void onDestroy() {
    if (!opened) inbox.close();
    inbox.detachReader(page);
    inbox.detachHost(this);
    webView.destroy();
    super.onDestroy();
  }

  @Override
  protected void onActivityResult(int requestCode, int resultCode, Intent data) {
    if (inbox.handleActivityResult(requestCode, resultCode, data)) return;
    super.onActivityResult(requestCode, resultCode, data);
  }
}
