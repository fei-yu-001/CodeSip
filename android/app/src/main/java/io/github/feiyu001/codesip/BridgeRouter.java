package io.github.feiyu001.codesip;

import android.webkit.JsPromptResult;
import android.webkit.WebView;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Collections;

// Routes bridge calls exclusively from the trusted main frame on AssetPolicy.ORIGIN.
// One-way commands use origin-scoped WebMessageListener when supported; synchronous
// calls use WebChromeClient.onJsPrompt with calling-frame URL verification.
// WebView.addJavascriptInterface is never used.
final class BridgeRouter {
  static final String MESSAGE_OBJECT = "CodeSipNativeMessage";
  static final String PROMPT_PREFIX = "__codesip_bridge_v1__";
  private static final int MAX_MESSAGE_CHARS = 20 * 1024 * 1024;
  private static final String FAILURE = "{\"ok\":false}";

  private final PageState page;
  private final boolean reader;
  private final FileBridge files;
  private final StorageBridge storage;
  private final QiqiBridge qiqi;
  private final LanBridge lan;
  private final UiBridge ui;

  BridgeRouter(PageState page, boolean reader, FileBridge files, StorageBridge storage,
      QiqiBridge qiqi, LanBridge lan, UiBridge ui) {
    this.page = page;
    this.reader = reader;
    this.files = files;
    this.storage = storage;
    this.qiqi = qiqi;
    this.lan = lan;
    this.ui = ui;
  }

  boolean attachMessageListener(WebView webView) {
    if (webView == null
        || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
      return false;
    }
    WebViewCompat.addWebMessageListener(
        webView,
        MESSAGE_OBJECT,
        Collections.singleton(AssetPolicy.ORIGIN),
        (view, message, sourceOrigin, isMainFrame, replyProxy) -> {
          String data = message != null ? message.getData() : null;
          String origin = sourceOrigin != null ? sourceOrigin.toString() : null;
          handleWebMessage(data, origin, isMainFrame);
        });
    return true;
  }

  boolean isPageTrusted() {
    return reader ? page.trustedLocal() : page.trustedApp();
  }

  boolean isFrameUrlTrusted(String url) {
    return reader ? AssetPolicy.trustedLocal(url) : AssetPolicy.trustedApp(url);
  }

  boolean isOriginAllowed(String origin) {
    return AssetPolicy.ORIGIN.equals(origin);
  }

  boolean handleWebMessage(String data, String sourceOrigin, boolean isMainFrame) {
    if (!isMainFrame || !isOriginAllowed(sourceOrigin) || !isPageTrusted()) {
      return false;
    }
    if (data == null || data.isEmpty() || data.length() > MAX_MESSAGE_CHARS) {
      return false;
    }
    return dispatchRaw(data) != null;
  }

  boolean onJsPrompt(String url, String message, JsPromptResult result) {
    if (message == null || !message.startsWith(PROMPT_PREFIX)) {
      if (!isFrameUrlTrusted(url) || !isPageTrusted()) {
        result.cancel();
        return true;
      }
      return false;
    }
    String response = handlePrompt(url, message);
    if (response == null) {
      result.cancel();
    } else {
      result.confirm(response);
    }
    return true;
  }

  String handlePrompt(String frameUrl, String message) {
    if (message == null || !message.startsWith(PROMPT_PREFIX)) return null;
    if (!isFrameUrlTrusted(frameUrl) || !isPageTrusted()) return null;
    if (message.length() > MAX_MESSAGE_CHARS + PROMPT_PREFIX.length()) return FAILURE;
    String raw = message.substring(PROMPT_PREFIX.length());
    Object value = dispatchRaw(raw);
    if (value == null) return FAILURE;
    return encode(value);
  }

  private Object dispatchRaw(String raw) {
    try {
      JSONObject payload = new JSONObject(raw);
      Object opValue = payload.opt("op");
      if (!(opValue instanceof String)) return null;
      String op = (String) opValue;
      JSONArray args = payload.optJSONArray("args");
      return dispatch(op, args);
    } catch (JSONException error) {
      return null;
    }
  }

  private Object dispatch(String op, JSONArray args) {
    switch (op) {
      case "storage.version":
        return storage != null ? storage.version() : null;
      case "storage.read": {
        if (storage == null) return null;
        String name = stringArg(args, 0);
        if (name == null) return null;
        return storage.read(name);
      }
      case "storage.write": {
        if (storage == null) return null;
        String name = stringArg(args, 0);
        String value = stringArg(args, 1);
        if (name == null || value == null) return null;
        return storage.write(name, value);
      }
      case "storage.remove": {
        if (storage == null) return null;
        String name = stringArg(args, 0);
        if (name == null) return null;
        return storage.remove(name);
      }
      case "storage.list":
        return storage != null ? storage.list() : null;
      case "storage.listBlobs": {
        if (storage == null) return null;
        String scope = stringArg(args, 0);
        if (scope == null) return null;
        return storage.listBlobs(scope);
      }
      case "storage.writeBlob": {
        if (storage == null) return null;
        String name = stringArg(args, 0);
        Integer offset = intArg(args, 1);
        Integer total = intArg(args, 2);
        String encoded = stringArg(args, 3);
        if (name == null || offset == null || total == null || encoded == null) return null;
        return storage.writeBlob(name, offset, total, encoded);
      }
      case "storage.readBlob": {
        if (storage == null) return null;
        String name = stringArg(args, 0);
        Integer offset = intArg(args, 1);
        Integer total = intArg(args, 2);
        if (name == null || offset == null || total == null) return null;
        return storage.readBlob(name, offset, total);
      }

      case "files.version":
        return files != null ? files.version() : null;
      case "files.events":
        return files != null ? files.events() : null;
      case "files.snapshot":
        return files != null ? files.snapshot() : null;
      case "files.read": {
        if (files == null) return null;
        String id = stringArg(args, 0);
        Integer offset = intArg(args, 1);
        if (id == null || offset == null) return null;
        return files.read(id, offset);
      }
      case "files.pendingImport":
        return files != null ? files.pendingImport() : null;
      case "files.acknowledgeImport": {
        if (files == null) return null;
        String id = stringArg(args, 0);
        if (id == null) return null;
        return files.acknowledgeImport(id);
      }
      case "files.openLibrary": {
        if (files == null) return null;
        String id = stringArg(args, 0);
        if (id == null) return null;
        return files.openLibrary(id);
      }
      case "files.share": {
        if (files == null) return null;
        String id = stringArg(args, 0);
        if (id == null) return null;
        return files.share(id);
      }
      case "files.shareText": {
        if (files == null) return null;
        String request = stringArg(args, 0);
        if (request == null) return null;
        return files.shareText(request);
      }
      case "files.shareStatus":
        return files != null ? files.shareStatus() : null;
      case "files.saveText": {
        if (files == null) return null;
        String name = stringArg(args, 0);
        String encoded = stringArg(args, 1);
        if (name == null || encoded == null) return null;
        return files.saveText(name, encoded);
      }
      case "files.close":
        return files != null ? files.close() : null;

      case "qiqi.version":
        return qiqi != null ? qiqi.version() : null;
      case "qiqi.start": {
        if (qiqi == null) return null;
        String raw = stringArg(args, 0);
        if (raw == null) return null;
        return qiqi.start(raw);
      }
      case "qiqi.cancel": {
        if (qiqi == null) return null;
        String id = stringArg(args, 0);
        if (id == null) return null;
        qiqi.cancel(id);
        return JSONObject.NULL;
      }

      case "lan.version":
        return lan != null ? lan.version() : null;
      case "lan.pair": {
        if (lan == null) return null;
        String raw = stringArg(args, 0);
        if (raw == null) return null;
        return lan.pair(raw);
      }
      case "lan.unpair":
        if (lan == null) return null;
        lan.unpair();
        return JSONObject.NULL;
      case "lan.cancelAll":
        if (lan == null) return null;
        lan.cancelAll();
        return JSONObject.NULL;
      case "lan.request": {
        if (lan == null) return null;
        String raw = stringArg(args, 0);
        if (raw == null) return null;
        return lan.request(raw);
      }

      case "ui.setTheme": {
        if (ui == null) return null;
        String theme = stringArg(args, 0);
        if (theme == null) return null;
        ui.setTheme(theme);
        return JSONObject.NULL;
      }

      default:
        return null;
    }
  }

  private static String encode(Object value) {
    try {
      JSONObject payload = new JSONObject();
      payload.put("ok", true);
      payload.put("value", value);
      return payload.toString();
    } catch (JSONException error) {
      return FAILURE;
    }
  }

  private static String stringArg(JSONArray args, int index) {
    if (args == null || index < 0 || index >= args.length() || args.isNull(index)) return null;
    Object value = args.opt(index);
    return value instanceof String ? (String) value : null;
  }

  private static Integer intArg(JSONArray args, int index) {
    if (args == null || index < 0 || index >= args.length() || args.isNull(index)) return null;
    Object value = args.opt(index);
    if (!(value instanceof Number)) return null;
    double number = ((Number) value).doubleValue();
    if (!Double.isFinite(number) || Math.rint(number) != number
        || number < Integer.MIN_VALUE || number > Integer.MAX_VALUE) {
      return null;
    }
    return (int) number;
  }
}
