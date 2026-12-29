package io.github.feiyu001.codesip;

import java.util.Locale;

final class AssetPolicy {
  static final String ORIGIN = "https://codesip-local.invalid";
  static final int CHUNK = 48 * 1024;
  static final int TEXT_LIMIT = 2 * 1024 * 1024;
  static final int ZIP_LIMIT = 24 * 1024 * 1024;

  private AssetPolicy() {}

  private static boolean safeName(String name) {
    return name.matches("[a-zA-Z0-9_][a-zA-Z0-9_.-]*");
  }

  static boolean appPath(String path) {
    if (path.equals("index.html") || path.equals("licenses/pi.txt") || path.equals("widget-sandbox.html"))
      return true;
    if (path.equals("icon.svg") || path.equals("icon.png") || path.equals("favicon.ico")
        || path.equals("manifest.webmanifest") || path.equals("startup.css")
        || path.equals("codesip-obsidian.zip")) return true;
    if (path.startsWith("assets/")) return safeName(path.substring(7));
    if (path.startsWith("art/")) return safeName(path.substring(4));
    return false;
  }

  static boolean isText(String path) {
    String lower = path.toLowerCase(Locale.ROOT);
    return lower.endsWith(".html") || lower.endsWith(".js") || lower.endsWith(".css")
        || lower.endsWith(".svg") || lower.endsWith(".txt") || lower.endsWith(".json")
        || lower.endsWith(".webmanifest");
  }

  static String mime(String path) {
    String lower = path.toLowerCase(Locale.ROOT);
    if (lower.endsWith(".html")) return "text/html";
    if (lower.endsWith(".js")) return "text/javascript";
    if (lower.endsWith(".css")) return "text/css";
    if (lower.endsWith(".svg")) return "image/svg+xml";
    if (lower.endsWith(".webp")) return "image/webp";
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".txt")) return "text/plain";
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
    if (lower.endsWith(".ico")) return "image/x-icon";
    if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/manifest+json";
    if (lower.endsWith(".zip")) return "application/zip";
    if (lower.endsWith(".woff2")) return "font/woff2";
    if (lower.endsWith(".woff")) return "font/woff";
    if (lower.endsWith(".ttf")) return "font/ttf";
    return "application/octet-stream";
  }

  static String appCsp() {
    return "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        + "img-src 'self' data: blob: https:; font-src 'self' data:; media-src 'self' blob: https:; "
        + "connect-src 'self' https: http://localhost:* http://127.0.0.1:*; worker-src 'self' blob:; "
        + "object-src 'none'; base-uri 'self'; frame-src 'self'; frame-ancestors 'none'";
  }

  static String localReaderCsp() {
    return "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; "
        + "img-src 'none'; connect-src 'none'; worker-src 'self'; object-src 'none'; base-uri 'none'; "
        + "form-action 'none'; frame-ancestors 'none'";
  }

  static String sandboxCsp() {
    return "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; "
        + "base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
  }

  static boolean trustedApp(String url) {
    if (url == null) return false;
    return url.equals(ORIGIN) || url.equals(ORIGIN + "/") || url.startsWith(ORIGIN + "/#")
        || url.equals(ORIGIN + "/index.html") || url.startsWith(ORIGIN + "/index.html#");
  }

  static boolean trustedLocal(String url) {
    return (ORIGIN + "/local-reader.html").equals(url);
  }

  static boolean validName(String name) {
    if (name == null || name.isEmpty() || name.length() > 180 || name.startsWith(".")) return false;
    if (name.endsWith(".") || name.endsWith(" ")) return false;
    for (int index = 0; index < name.length(); index++) {
      char value = name.charAt(index);
      if (value < 0x20 || value == 0x7f || value == '\\' || value == '/' || value == ':' || value == '<'
          || value == '>' || value == '"' || value == '|' || value == '?' || value == '*'
          || (value >= 0x202a && value <= 0x202e) || (value >= 0x2066 && value <= 0x2069)) return false;
    }
    return name.matches("(?i).*\\.(md|mdown|markdown|markdn|txt|log|csv|json|jsonc|yaml|yml|toml|xml|html|"
        + "css|scss|js|jsx|ts|tsx|mjs|cjs|py|rs|go|java|kt|c|h|cpp|hpp|cs|swift|sql|sh|ets|zip)$");
  }

  static int fileLimit(String name) {
    return name.toLowerCase(Locale.ROOT).endsWith(".zip") ? ZIP_LIMIT : TEXT_LIMIT;
  }

  static String shareMime(String name) {
    String lower = name.toLowerCase(Locale.ROOT);
    if (lower.endsWith(".zip")) return "application/zip";
    if (lower.endsWith(".md") || lower.endsWith(".mdown") || lower.endsWith(".markdown")
        || lower.endsWith(".markdn")) return "text/markdown";
    return "text/plain";
  }
}
