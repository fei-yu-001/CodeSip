package io.github.feiyu001.codesip;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;

import java.io.File;

public final class MainActivity extends Activity {
  private static final int REQUEST_FILE = 41;

  private WebView webView;
  private PageState page;
  private QiqiBridge qiqi;
  private LanBridge lan;
  private FileInbox inbox;
  private ValueCallback<Uri[]> fileCallback;

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    inbox = ((CodeSipApplication) getApplication()).inbox();
    webView = new WebView(this);
    page = new PageState(webView);
    WebSettings settings = webView.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setDatabaseEnabled(true);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    settings.setSupportZoom(false);
    settings.setBuiltInZoomControls(false);
    settings.setDisplayZoomControls(false);
    settings.setTextZoom(100);
    settings.setMediaPlaybackRequiresUserGesture(true);
    settings.setCacheMode(WebSettings.LOAD_DEFAULT);
    webView.setBackgroundColor(0xFFF8F6F0);
    webView.setWebViewClient(new AssetServer(this, page, true));
    webView.setWebChromeClient(new ChromeClient());
    qiqi = new QiqiBridge(page);
    lan = new LanBridge(page);
    webView.addJavascriptInterface(new FileBridge(inbox, page, false, null, null),
        "CodeSipNativeFiles");
    webView.addJavascriptInterface(new StorageBridge(new File(getFilesDir(), "userdata"), page),
        "CodeSipNativeStorage");
    webView.addJavascriptInterface(qiqi, "CodeSipNativeQiqi");
    webView.addJavascriptInterface(lan, "CodeSipNativeLan");
    webView.addJavascriptInterface(new UiBridge(this, webView, page), "CodeSipNativeUi");
    setContentView(webView, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT));
    inbox.attachApp(page);
    webView.loadUrl(AssetPolicy.ORIGIN + "/index.html");
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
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
  protected void onDestroy() {
    inbox.detachApp(page);
    inbox.detachHost(this);
    qiqi.shutdown();
    lan.shutdown();
    webView.destroy();
    super.onDestroy();
  }

  @Override
  public void onBackPressed() {
    if (webView != null && webView.canGoBack()) {
      webView.goBack();
      return;
    }
    super.onBackPressed();
  }

  @Override
  protected void onActivityResult(int requestCode, int resultCode, Intent data) {
    if (inbox.handleActivityResult(requestCode, resultCode, data)) return;
    if (requestCode == REQUEST_FILE) {
      ValueCallback<Uri[]> callback = fileCallback;
      fileCallback = null;
      if (callback != null) {
        Uri[] result = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
        callback.onReceiveValue(result);
      }
      return;
    }
    super.onActivityResult(requestCode, resultCode, data);
  }

  private final class ChromeClient extends WebChromeClient {
    @Override
    public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
        FileChooserParams params) {
      if (fileCallback != null) fileCallback.onReceiveValue(null);
      fileCallback = callback;
      Intent intent = null;
      try {
        intent = params.createIntent();
      } catch (RuntimeException ignored) {
      }
      if (intent == null) {
        intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
      }
      try {
        startActivityForResult(Intent.createChooser(intent, "选择文件"), REQUEST_FILE);
        return true;
      } catch (RuntimeException error) {
        fileCallback = null;
        callback.onReceiveValue(null);
        return false;
      }
    }
  }
}
