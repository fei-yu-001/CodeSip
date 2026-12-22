package io.github.feiyu001.codesip;

import android.content.Context;
import android.graphics.Bitmap;
import android.net.http.SslError;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

final class AssetServer extends WebViewClient {
  private static final String BRIDGE_TAG = "<script src=\"/native-bridge.js\"></script>";

  private final Context context;
  private final PageState page;
  private final boolean allowNetwork;
  private final Runnable onMainPageStart;
  private final Runnable onMainPageError;

  AssetServer(Context context, PageState page, boolean allowNetwork) {
    this(context, page, allowNetwork, null, null);
  }

  AssetServer(Context context, PageState page, boolean allowNetwork,
      Runnable onMainPageStart, Runnable onMainPageError) {
    this.context = context.getApplicationContext();
    this.page = page;
    this.allowNetwork = allowNetwork;
    this.onMainPageStart = onMainPageStart;
    this.onMainPageError = onMainPageError;
  }

  @Override
  public void onPageStarted(WebView view, String url, Bitmap favicon) {
    page.set(url);
    if (onMainPageStart != null) onMainPageStart.run();
  }

  @Override
  public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
    if (request != null && request.isForMainFrame() && onMainPageError != null) {
      onMainPageError.run();
    }
  }

  @Override
  public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
    String url = request.getUrl().toString();
    return allowNetwork ? !AssetPolicy.trustedApp(url) : !AssetPolicy.trustedLocal(url);
  }

  @Override
  public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
    handler.cancel();
  }

  @Override
  public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
    String url = request.getUrl().toString();
    // Everything outside the packaged origin keeps normal WebView networking
    // only on the main reader; the external file preview stays offline.
    if (!url.startsWith(AssetPolicy.ORIGIN + "/")) return allowNetwork ? null : notFound();
    if (request.isForMainFrame()) page.set(url);
    if (!"GET".equalsIgnoreCase(request.getMethod())) return notFound();
    String rest = url.substring(AssetPolicy.ORIGIN.length() + 1);
    int end = rest.length();
    int query = rest.indexOf('?');
    if (query >= 0 && query < end) end = query;
    int hash = rest.indexOf('#');
    if (hash >= 0 && hash < end) end = hash;
    String path = rest.substring(0, end);
    if (path.isEmpty()) path = "index.html";
    try {
      path = URLDecoder.decode(path.replace("+", "%2B"), "UTF-8");
    } catch (IOException | IllegalArgumentException error) {
      return notFound();
    }
    if (path.equals("native-bridge.js")) return serveBridge();
    boolean reader = path.equals("local-reader.html");
    boolean sandbox = path.equals("widget-sandbox.html");
    if (!AssetPolicy.appPath(path) && !reader) return notFound();
    String policy = sandbox ? AssetPolicy.sandboxCsp()
        : reader ? AssetPolicy.localReaderCsp() : AssetPolicy.appCsp();
    try {
      byte[] bytes;
      try (InputStream input = context.getAssets().open("app/" + path)) {
        bytes = readAll(input);
      }
      if (path.equals("index.html") || path.equals("local-reader.html")) bytes = injectBridge(bytes);
      String encoding = AssetPolicy.isText(path) ? "utf-8" : null;
      return new WebResourceResponse(AssetPolicy.mime(path), encoding, 200, "OK",
          headers(policy, !reader && !sandbox), new ByteArrayInputStream(bytes));
    } catch (IOException error) {
      return notFound();
    }
  }

  private WebResourceResponse serveBridge() {
    try {
      byte[] bytes;
      try (InputStream input = context.getAssets().open("bridge/native-bridge.js")) {
        bytes = readAll(input);
      }
      return new WebResourceResponse("text/javascript", "utf-8", 200, "OK",
          headers(AssetPolicy.appCsp(), false), new ByteArrayInputStream(bytes));
    } catch (IOException error) {
      return notFound();
    }
  }

  private static byte[] injectBridge(byte[] html) {
    String text = new String(html, StandardCharsets.UTF_8);
    int index = text.indexOf("</head>");
    if (index >= 0) text = text.substring(0, index) + BRIDGE_TAG + text.substring(index);
    else text = BRIDGE_TAG + text;
    return text.getBytes(StandardCharsets.UTF_8);
  }

  private static Map<String, String> headers(String policy, boolean cacheable) {
    Map<String, String> headers = new HashMap<>();
    headers.put("Content-Security-Policy", policy);
    headers.put("X-Content-Type-Options", "nosniff");
    headers.put("Cache-Control", cacheable ? "no-cache" : "no-store");
    return headers;
  }

  private static WebResourceResponse notFound() {
    Map<String, String> headers = new HashMap<>();
    headers.put("X-Content-Type-Options", "nosniff");
    headers.put("Cache-Control", "no-store");
    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers,
        new ByteArrayInputStream(new byte[0]));
  }

  private static byte[] readAll(InputStream input) throws IOException {
    ByteArrayOutputStream output = new ByteArrayOutputStream();
    byte[] buffer = new byte[16384];
    int read;
    while ((read = input.read(buffer)) != -1) {
      if (read > 0) output.write(buffer, 0, read);
    }
    return output.toByteArray();
  }
}
