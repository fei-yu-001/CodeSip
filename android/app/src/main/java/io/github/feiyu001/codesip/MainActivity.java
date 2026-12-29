package io.github.feiyu001.codesip;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JsPromptResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

public final class MainActivity extends Activity {
  private static final int REQUEST_FILE = 41;

  private WebView webView;
  private View errorView;
  private PageState page;
  private QiqiBridge qiqi;
  private LanBridge lan;
  private BridgeRouter bridgeRouter;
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
    qiqi = new QiqiBridge(page);
    lan = new LanBridge(page);
    webView.setWebViewClient(new AssetServer(this, page, true,
        () -> {
          qiqi.cancelAll();
          runOnUiThread(this::hideError);
        },
        () -> runOnUiThread(this::showError)));
    bridgeRouter = new BridgeRouter(
        page,
        false,
        new FileBridge(inbox, page, false, null, null),
        new StorageBridge(new File(getFilesDir(), "userdata"), page),
        qiqi,
        lan,
        new UiBridge(this, webView, page));
    webView.setWebChromeClient(new ChromeClient());
    bridgeRouter.attachMessageListener(webView);

    FrameLayout container = new FrameLayout(this);
    container.addView(webView, new FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    errorView = buildErrorView();
    errorView.setVisibility(View.GONE);
    container.addView(errorView, new FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    setContentView(container, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT));
    inbox.attachApp(page);
    webView.loadUrl(AssetPolicy.ORIGIN + "/index.html");
  }

  private View buildErrorView() {
    float density = getResources().getDisplayMetrics().density;
    LinearLayout layout = new LinearLayout(this);
    layout.setOrientation(LinearLayout.VERTICAL);
    layout.setGravity(Gravity.CENTER);
    layout.setBackgroundColor(0xFFF8F6F0);
    int pad = Math.round(32 * density);
    layout.setPadding(pad, pad, pad, pad);

    TextView brand = new TextView(this);
    brand.setText("CodeSip");
    brand.setTextColor(0xFF25414A);
    brand.setTextSize(TypedValue.COMPLEX_UNIT_SP, 28);
    brand.setTypeface(Typeface.DEFAULT_BOLD);
    layout.addView(brand);

    TextView subtitle = new TextView(this);
    subtitle.setText("暂时无法打开阅读空间");
    subtitle.setTextColor(0xFF202929);
    subtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
    LinearLayout.LayoutParams subParams = new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    subParams.topMargin = Math.round(14 * density);
    layout.addView(subtitle, subParams);

    Button retry = new Button(this);
    retry.setText("重新加载");
    retry.setTextColor(0xFFFFFFFF);
    retry.setBackgroundColor(0xFF365E64);
    retry.setAllCaps(false);
    int hPad = Math.round(24 * density);
    int vPad = Math.round(10 * density);
    retry.setPadding(hPad, vPad, hPad, vPad);
    retry.setOnClickListener(view -> {
      hideError();
      webView.loadUrl(AssetPolicy.ORIGIN + "/index.html");
    });
    LinearLayout.LayoutParams btnParams = new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    btnParams.topMargin = Math.round(20 * density);
    layout.addView(retry, btnParams);
    return layout;
  }

  private void showError() {
    if (errorView != null) errorView.setVisibility(View.VISIBLE);
  }

  private void hideError() {
    if (errorView != null) errorView.setVisibility(View.GONE);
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
        callback.onReceiveValue(parseFileResult(resultCode, data));
      }
      return;
    }
    super.onActivityResult(requestCode, resultCode, data);
  }

  private static Uri[] parseFileResult(int resultCode, Intent data) {
    if (resultCode != Activity.RESULT_OK || data == null) return null;
    ClipData clip = data.getClipData();
    if (clip != null && clip.getItemCount() > 0) {
      List<Uri> uris = new ArrayList<>(clip.getItemCount());
      for (int index = 0; index < clip.getItemCount(); index++) {
        Uri uri = clip.getItemAt(index).getUri();
        if (uri != null) uris.add(uri);
      }
      if (!uris.isEmpty()) return uris.toArray(new Uri[0]);
    }
    return WebChromeClient.FileChooserParams.parseResult(resultCode, data);
  }

  private final class ChromeClient extends WebChromeClient {
    @Override
    public boolean onJsPrompt(WebView view, String url, String message, String defaultValue,
        JsPromptResult result) {
      return bridgeRouter.onJsPrompt(url, message, result)
          || super.onJsPrompt(view, url, message, defaultValue, result);
    }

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
      if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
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
