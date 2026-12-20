package io.github.feiyu001.codesip;

import android.util.Base64;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;

import javax.net.ssl.SSLException;

// Sends the reading assistant's model requests from the app process, so the
// packaged reader does not depend on WebView CORS. Keys stay in the page and
// only travel in the Authorization header of the configured endpoint.
final class QiqiBridge {
  private static final int RESPONSE_LIMIT = 4 * 1024 * 1024;
  private static final int CONNECT_TIMEOUT = 20000;
  private static final int READ_TIMEOUT = 60000;
  private static final long TOTAL_TIMEOUT = 120000;

  private final PageState page;
  private final ScheduledExecutorService scheduler =
      Executors.newSingleThreadScheduledExecutor(daemon("codesip-qiqi-timer"));
  private final ScheduledExecutorService worker =
      Executors.newSingleThreadScheduledExecutor(daemon("codesip-qiqi-request"));
  private final Object lock = new Object();
  private Pending current;

  private static final class Pending {
    final String id;
    volatile boolean closed;
    HttpURLConnection connection;
    ScheduledFuture<?> timer;

    Pending(String id) {
      this.id = id;
    }
  }

  QiqiBridge(PageState page) {
    this.page = page;
  }

  private static ThreadFactory daemon(final String name) {
    return runnable -> {
      Thread thread = new Thread(runnable, name);
      thread.setDaemon(true);
      return thread;
    };
  }

  @JavascriptInterface
  public int version() {
    return page.trustedApp() ? 1 : 0;
  }

  @JavascriptInterface
  public String start(String raw) {
    if (!page.trustedApp()) return "unavailable";
    if (raw == null || raw.length() > 1100000) return "invalid";
    final String id;
    final boolean isGet;
    final String endpoint;
    final String authorization;
    final String body;
    try {
      JSONObject input = new JSONObject(raw);
      id = input.optString("id", "");
      if (!id.matches("[a-zA-Z0-9-]{1,80}")) return "invalid";
      String method = input.has("method") ? input.optString("method", "") : "POST";
      if (!method.equals("GET") && !method.equals("POST")) return "invalid";
      isGet = method.equals("GET");
      endpoint = input.optString("endpoint", "");
      authorization = input.optString("authorization", "");
      body = input.optString("body", "");
      if (endpoint.length() > 4096 || authorization.length() > 4103 || body.length() > 1048576)
        return "invalid";
      if (authorization.indexOf('\r') >= 0 || authorization.indexOf('\n') >= 0) return "invalid";
      if (!authorization.isEmpty() && !authorization.startsWith("Bearer ")) return "invalid";
      URL url = new URL(endpoint);
      String host = url.getHost();
      boolean local = host.equals("localhost") || host.equals("127.0.0.1")
          || host.equals("[::1]") || host.equals("::1");
      if (!url.getProtocol().equals("https") && !(local && url.getProtocol().equals("http")))
        return "invalid";
      if (url.getUserInfo() != null) return "invalid";
      if (url.getQuery() != null && !url.getQuery().isEmpty()) return "invalid";
      if (url.getRef() != null) return "invalid";
      String path = url.getPath();
      if (isGet) {
        if (!path.endsWith("/models") || !body.isEmpty()) return "invalid";
      } else {
        if (!path.endsWith("/chat/completions")) return "invalid";
        // Reject malformed JSON before sending credentials. Content is never executed.
        new JSONObject(body);
      }
    } catch (Exception error) {
      return "invalid";
    }
    final Pending pending = new Pending(id);
    synchronized (lock) {
      if (current != null) return "busy";
      current = pending;
    }
    pending.timer = scheduler.schedule(() -> fail(pending, "timeout"), TOTAL_TIMEOUT,
        TimeUnit.MILLISECONDS);
    worker.execute(() -> perform(pending, isGet, endpoint, authorization, body));
    return "ok";
  }

  @JavascriptInterface
  public void cancel(String id) {
    if (!page.trustedApp() || id == null) return;
    Pending pending;
    synchronized (lock) {
      pending = current != null && current.id.equals(id) ? current : null;
    }
    if (pending != null) dispose(pending);
  }

  void cancelAll() {
    Pending pending;
    synchronized (lock) {
      pending = current;
    }
    if (pending != null) dispose(pending);
  }

  void shutdown() {
    cancelAll();
    worker.shutdownNow();
    scheduler.shutdownNow();
  }

  private void perform(Pending pending, boolean isGet, String endpoint, String authorization,
      String body) {
    HttpURLConnection connection = null;
    try {
      if (pending.closed) return;
      connection = (HttpURLConnection) new URL(endpoint).openConnection();
      pending.connection = connection;
      if (pending.closed) return;
      connection.setInstanceFollowRedirects(false);
      connection.setUseCaches(false);
      connection.setConnectTimeout(CONNECT_TIMEOUT);
      connection.setReadTimeout(READ_TIMEOUT);
      connection.setRequestProperty("accept",
          isGet ? "application/json" : "text/event-stream, application/json");
      connection.setRequestProperty("cache-control", "no-store");
      if (!authorization.isEmpty()) connection.setRequestProperty("authorization", authorization);
      if (isGet) {
        connection.setRequestMethod("GET");
      } else {
        connection.setRequestMethod("POST");
        connection.setDoOutput(true);
        connection.setRequestProperty("content-type", "application/json");
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        connection.setFixedLengthStreamingMode(bytes.length);
        try (OutputStream output = connection.getOutputStream()) {
          output.write(bytes);
        }
      }
      if (pending.closed) return;
      int status = connection.getResponseCode();
      if (pending.closed) return;
      if (status >= 300 && status < 400) {
        fail(pending, "redirect");
        return;
      }
      if (status < 200 || status > 599) {
        fail(pending, "network");
        return;
      }
      String contentType = connection.getContentType();
      if (contentType == null) contentType = "";
      if (contentType.length() > 200) contentType = contentType.substring(0, 200);
      emit(pending, headersEvent(pending.id, status, contentType));
      InputStream input = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
      if (input != null) {
        try (InputStream stream = input) {
          byte[] buffer = new byte[32768];
          int total = 0;
          int read;
          while (!pending.closed && (read = stream.read(buffer)) != -1) {
            if (read <= 0) continue;
            total += read;
            if (total > RESPONSE_LIMIT) {
              fail(pending, "too_large");
              return;
            }
            emit(pending, dataEvent(pending.id,
                Base64.encodeToString(Arrays.copyOf(buffer, read), Base64.NO_WRAP)));
          }
        }
      }
      if (!dispose(pending)) return;
      emitRaw(endEvent(pending.id));
    } catch (SocketTimeoutException error) {
      fail(pending, "timeout");
    } catch (UnknownHostException error) {
      fail(pending, "dns");
    } catch (SSLException error) {
      fail(pending, "tls");
    } catch (IOException | RuntimeException error) {
      fail(pending, "network");
    } finally {
      if (connection != null) {
        try {
          connection.disconnect();
        } catch (RuntimeException ignored) {
        }
      }
    }
  }

  private boolean dispose(Pending pending) {
    boolean wasOpen;
    synchronized (lock) {
      wasOpen = !pending.closed;
      pending.closed = true;
      if (current == pending) current = null;
    }
    if (pending.timer != null) pending.timer.cancel(false);
    HttpURLConnection connection = pending.connection;
    if (connection != null) {
      try {
        connection.disconnect();
      } catch (RuntimeException ignored) {
      }
    }
    return wasOpen;
  }

  private void fail(Pending pending, String code) {
    if (!dispose(pending)) return;
    emitRaw(errorEvent(pending.id, code));
  }

  private void emit(Pending pending, String event) {
    if (pending.closed) return;
    emitRaw(event);
  }

  private void emitRaw(String event) {
    page.dispatch("window.__codesipQiqiEvent&&window.__codesipQiqiEvent("
        + JSONObject.quote(event) + ")");
  }

  private static String headersEvent(String id, int status, String contentType) {
    try {
      JSONObject event = new JSONObject();
      event.put("id", id);
      event.put("type", "headers");
      event.put("status", status);
      event.put("contentType", contentType);
      return event.toString();
    } catch (Exception error) {
      return "{}";
    }
  }

  private static String dataEvent(String id, String data) {
    try {
      JSONObject event = new JSONObject();
      event.put("id", id);
      event.put("type", "data");
      event.put("data", data);
      return event.toString();
    } catch (Exception error) {
      return "{}";
    }
  }

  private static String endEvent(String id) {
    try {
      JSONObject event = new JSONObject();
      event.put("id", id);
      event.put("type", "end");
      return event.toString();
    } catch (Exception error) {
      return "{}";
    }
  }

  private static String errorEvent(String id, String code) {
    try {
      JSONObject event = new JSONObject();
      event.put("id", id);
      event.put("type", "error");
      event.put("code", code);
      return event.toString();
    } catch (Exception error) {
      return "{}";
    }
  }
}
