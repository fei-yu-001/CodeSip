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
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;

// WebView cannot reach the paired computer over plain HTTP from the packaged
// HTTPS page. This bridge is the only path to it and validates every target.
final class LanBridge {
  private static final int RESPONSE_LIMIT = 8 * 1024 * 1024;
  private static final int BODY_LIMIT = 8 * 1024 * 1024;
  private static final int MAX_PENDING = 2;
  private static final long TOTAL_TIMEOUT = 30000;
  private static final int CONNECT_TIMEOUT = 8000;
  private static final int READ_TIMEOUT = 15000;

  private final PageState page;
  private final ConcurrentHashMap<String, Pending> pending = new ConcurrentHashMap<>();
  private final ExecutorService worker = Executors.newCachedThreadPool(daemon("codesip-lan"));
  private final ScheduledExecutorService scheduler =
      Executors.newSingleThreadScheduledExecutor(daemon("codesip-lan-timer"));
  private volatile String protocol = "http";
  private volatile String host = "";
  private volatile int port = 0;
  private volatile String token = "";

  private static final class Pending {
    final String id;
    volatile boolean closed;
    volatile HttpURLConnection connection;
    ScheduledFuture<?> timer;

    Pending(String id) {
      this.id = id;
    }
  }

  LanBridge(PageState page) {
    this.page = page;
  }

  private static ThreadFactory daemon(final String name) {
    return runnable -> {
      Thread thread = new Thread(runnable, name);
      thread.setDaemon(true);
      return thread;
    };
  }

  private static boolean privateHost(String value) {
    if (value == null) return false;
    String[] parts = value.split("\\.", -1);
    if (parts.length != 4) return false;
    int[] values = new int[4];
    for (int index = 0; index < 4; index++) {
      String part = parts[index];
      if (!part.matches("0|[1-9][0-9]{0,2}")) return false;
      int number = Integer.parseInt(part);
      if (number > 255) return false;
      values[index] = number;
    }
    int a = values[0];
    int b = values[1];
    return a == 10 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31);
  }

  @JavascriptInterface
  public int version() {
    return page.trustedApp() ? 1 : 0;
  }

  @JavascriptInterface
  public boolean pair(String raw) {
    if (!page.trustedApp() || raw == null || raw.length() > 4096) return false;
    try {
      JSONObject input = new JSONObject(raw);
      String nextHost = input.optString("host", "");
      String nextProtocol = input.has("protocol") ? input.optString("protocol", "") : "http";
      Object rawPort = input.opt("port");
      String nextToken = input.optString("token", "");
      String pairingId = input.optString("pairingId", "");
      if (!privateHost(nextHost)) return false;
      if (!nextProtocol.equals("http") && !nextProtocol.equals("https")) return false;
      if (!(rawPort instanceof Integer)) return false;
      int nextPort = (Integer) rawPort;
      if (nextPort < 1024 || nextPort > 65535) return false;
      if (!nextToken.matches("csl_[a-zA-Z0-9_-]{16,196}")) return false;
      if (!pairingId.matches("[a-zA-Z0-9_-]{1,200}")) return false;
      protocol = nextProtocol;
      host = nextHost;
      port = nextPort;
      token = nextToken;
      return true;
    } catch (Exception error) {
      return false;
    }
  }

  @JavascriptInterface
  public void unpair() {
    if (!page.trustedApp()) return;
    cancelAll();
    host = "";
    port = 0;
    token = "";
  }

  @JavascriptInterface
  public String request(String raw) {
    if (!page.trustedApp()) return "unavailable";
    if (host.isEmpty() || port == 0 || token.isEmpty()) return "unpaired";
    if (raw == null || raw.length() > BODY_LIMIT * 2 + 8192) return "invalid";
    final String id;
    final boolean isGet;
    final String path;
    final String body;
    try {
      JSONObject input = new JSONObject(raw);
      id = input.optString("id", "");
      if (!id.matches("[a-zA-Z0-9-]{1,80}")) return "invalid";
      String method = input.optString("method", "");
      if (!method.equals("GET") && !method.equals("POST")) return "invalid";
      isGet = method.equals("GET");
      path = input.optString("path", "");
      body = input.optString("body", "");
      if (path.length() > 6400 || body.length() > BODY_LIMIT) return "invalid";
      if (isGet) {
        if (!body.isEmpty()) return "invalid";
        boolean allowed = path.equals("/status") || path.equals("/manifest")
            || path.matches("/file\\?path=[a-zA-Z0-9_.!~*'()%\\-]+");
        if (!allowed) return "invalid";
      } else {
        if (!path.equals("/annotations") && !path.equals("/edits")) return "invalid";
        // Reject malformed JSON before sending the pairing token.
        new JSONObject(body);
      }
    } catch (Exception error) {
      return "invalid";
    }
    if (pending.size() >= MAX_PENDING || pending.containsKey(id)) return "busy";
    final Pending current = new Pending(id);
    if (pending.putIfAbsent(id, current) != null) return "busy";
    if (pending.size() > MAX_PENDING) {
      pending.remove(id);
      return "busy";
    }
    current.timer = scheduler.schedule(() -> fail(current, "timeout"), TOTAL_TIMEOUT,
        TimeUnit.MILLISECONDS);
    final String endpoint = protocol + "://" + host + ":" + port + path;
    final String authorization = "Bearer " + token;
    worker.execute(() -> perform(current, isGet, endpoint, authorization, body));
    return "ok";
  }

  @JavascriptInterface
  public void cancelAll() {
    if (!page.trustedApp()) return;
    for (Pending current : pending.values()) fail(current, "cancelled");
  }

  void shutdown() {
    for (Pending current : pending.values()) fail(current, "cancelled");
    worker.shutdownNow();
    scheduler.shutdownNow();
  }

  private void perform(Pending current, boolean isGet, String endpoint, String authorization,
      String body) {
    HttpURLConnection connection = null;
    try {
      if (current.closed) return;
      connection = (HttpURLConnection) new URL(endpoint).openConnection();
      current.connection = connection;
      if (current.closed) return;
      connection.setInstanceFollowRedirects(false);
      connection.setUseCaches(false);
      connection.setConnectTimeout(CONNECT_TIMEOUT);
      connection.setReadTimeout(READ_TIMEOUT);
      connection.setRequestProperty("accept", "application/json, application/octet-stream");
      connection.setRequestProperty("authorization", authorization);
      connection.setRequestProperty("cache-control", "no-store");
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
      if (current.closed) return;
      int status = connection.getResponseCode();
      if (current.closed) return;
      if (status <= 0) {
        fail(current, "network");
        return;
      }
      emit(current, headersEvent(current.id, status));
      InputStream input = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
      if (input != null) {
        try (InputStream stream = input) {
          byte[] buffer = new byte[32768];
          int total = 0;
          int read;
          while (!current.closed && (read = stream.read(buffer)) != -1) {
            if (read <= 0) continue;
            total += read;
            if (total > RESPONSE_LIMIT) {
              fail(current, "too_large");
              return;
            }
            emit(current, dataEvent(current.id,
                Base64.encodeToString(Arrays.copyOf(buffer, read), Base64.NO_WRAP)));
          }
        }
      }
      if (!dispose(current)) return;
      emitRaw(endEvent(current.id));
    } catch (SocketTimeoutException error) {
      fail(current, "timeout");
    } catch (UnknownHostException error) {
      fail(current, "network");
    } catch (IOException | RuntimeException error) {
      fail(current, "network");
    } finally {
      if (connection != null) {
        try {
          connection.disconnect();
        } catch (RuntimeException ignored) {
        }
      }
    }
  }

  private boolean dispose(Pending current) {
    boolean wasOpen;
    synchronized (current) {
      wasOpen = !current.closed;
      current.closed = true;
    }
    pending.remove(current.id, current);
    if (current.timer != null) current.timer.cancel(false);
    HttpURLConnection connection = current.connection;
    if (connection != null) {
      try {
        connection.disconnect();
      } catch (RuntimeException ignored) {
      }
    }
    return wasOpen;
  }

  private void fail(Pending current, String code) {
    if (!dispose(current)) return;
    emitRaw(errorEvent(current.id, code));
  }

  private void emit(Pending current, String event) {
    if (current.closed) return;
    emitRaw(event);
  }

  private void emitRaw(String event) {
    page.dispatch("window.__codesipLanEvent&&window.__codesipLanEvent("
        + JSONObject.quote(event) + ")");
  }

  private static String headersEvent(String id, int status) {
    try {
      JSONObject event = new JSONObject();
      event.put("id", id);
      event.put("type", "headers");
      event.put("status", status);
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
