package io.github.feiyu001.codesip;

import android.util.Base64;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

// A flat, app-private backup of the local reader's durable keys. Names are
// hashed by the web layer, so this bridge never receives a user path.
final class StorageBridge {
  private static final int MAX_CHARS = 6 * 1024 * 1024;
  private static final int CHUNK = 48 * 1024;
  private static final int MAX_BLOB = 8 * 1024 * 1024;
  private static final String NAME = "[a-zA-Z0-9][a-zA-Z0-9._-]{0,180}";
  private static final String BLOB_NAME = "[a-f0-9]{64}\\.[a-f0-9]{64}\\.blob";
  private static final String SCOPE = "[a-f0-9]{64}";

  private final File root;
  private final PageState page;

  StorageBridge(File root, PageState page) {
    this.root = root;
    this.page = page;
  }

  private boolean allowed() {
    return page.trustedApp();
  }

  static boolean validStorageName(String name) {
    return name != null && name.matches(NAME) && !name.contains("..") && !name.endsWith(".tmp");
  }

  @JavascriptInterface
  public int version() {
    return allowed() ? 1 : 0;
  }

  @JavascriptInterface
  public String read(String name) {
    if (!allowed() || !validStorageName(name) || !name.endsWith(".json")) return "";
    try {
      File file = new File(root, name);
      if (!file.isFile() || file.length() > (long) MAX_CHARS * 4) return "";
      String text = new String(readFile(file), StandardCharsets.UTF_8);
      return text.length() <= MAX_CHARS ? text : "";
    } catch (IOException error) {
      return "";
    }
  }

  @JavascriptInterface
  public boolean write(String name, String value) {
    if (!allowed() || !validStorageName(name) || !name.endsWith(".json")) return false;
    if (value == null || value.isEmpty() || value.length() > MAX_CHARS) return false;
    if (!root.isDirectory() && !root.mkdirs()) return false;
    File target = new File(root, name);
    File temporary = new File(root, name + ".tmp");
    try {
      byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
      try (FileOutputStream output = new FileOutputStream(temporary)) {
        output.write(bytes);
        output.getFD().sync();
      }
      // A failed replacement must leave the last committed file intact.
      if (temporary.renameTo(target)) return true;
      if (target.exists() && target.delete() && temporary.renameTo(target)) return true;
      temporary.delete();
      return false;
    } catch (IOException error) {
      temporary.delete();
      return false;
    }
  }

  @JavascriptInterface
  public boolean remove(String name) {
    if (!allowed() || !validStorageName(name)) return false;
    File target = new File(root, name);
    if (!target.isFile()) return false;
    return target.delete();
  }

  @JavascriptInterface
  public String list() {
    if (!allowed()) return "[]";
    JSONArray names = new JSONArray();
    File[] files = root.listFiles();
    if (files != null) {
      for (File file : files) {
        String name = file.getName();
        if (file.isFile() && validStorageName(name) && name.endsWith(".json")) names.put(name);
      }
    }
    return names.toString();
  }

  private boolean validChunk(String name, int offset, int total) {
    if (!allowed() || name == null || !name.matches(BLOB_NAME)) return false;
    if (total < 0 || total > MAX_BLOB) return false;
    if (offset < 0 || offset % CHUNK != 0) return false;
    return offset < total || (offset == 0 && total == 0);
  }

  @JavascriptInterface
  public boolean writeBlob(String name, int offset, int total, String encoded) {
    if (!validChunk(name, offset, total)) return false;
    if (encoded == null || encoded.length() > CHUNK * 4 / 3) return false;
    File target = new File(root, name);
    File temporary = new File(root, name + ".tmp");
    try {
      byte[] bytes = encoded.isEmpty() ? new byte[0] : Base64.decode(encoded, Base64.DEFAULT);
      if (bytes.length != Math.min(CHUNK, total - offset)) return false;
      if (offset == 0) {
        if (!root.isDirectory() && !root.mkdirs()) return false;
      } else if (!temporary.isFile() || temporary.length() != offset) {
        return false;
      }
      boolean finalChunk = offset + bytes.length == total;
      try (FileOutputStream output = new FileOutputStream(temporary, offset > 0)) {
        output.write(bytes);
        if (finalChunk) output.getFD().sync();
      }
      if (!finalChunk) return true;
      if (temporary.renameTo(target)) return true;
      if (target.exists() && target.delete() && temporary.renameTo(target)) return true;
      temporary.delete();
      return false;
    } catch (IOException | IllegalArgumentException error) {
      temporary.delete();
      return false;
    }
  }

  @JavascriptInterface
  public String readBlob(String name, int offset, int total) {
    if (!validChunk(name, offset, total)) return "";
    File target = new File(root, name);
    if (!target.isFile() || target.length() != total) return "";
    if (total == 0) return "empty";
    int length = Math.min(CHUNK, total - offset);
    byte[] bytes = new byte[length];
    try (FileInputStream input = new FileInputStream(target)) {
      long skipped = 0;
      while (skipped < offset) {
        long step = input.skip(offset - skipped);
        if (step <= 0) return "";
        skipped += step;
      }
      int read = 0;
      while (read < length) {
        int count = input.read(bytes, read, length - read);
        if (count <= 0) return "";
        read += count;
      }
      return Base64.encodeToString(bytes, Base64.NO_WRAP);
    } catch (IOException error) {
      return "";
    }
  }

  @JavascriptInterface
  public String listBlobs(String scope) {
    if (!allowed() || scope == null || !scope.matches(SCOPE)) return "[]";
    JSONArray names = new JSONArray();
    File[] files = root.listFiles();
    if (files != null) {
      String prefix = scope + ".";
      for (File file : files) {
        String name = file.getName();
        if (file.isFile() && name.matches(BLOB_NAME) && name.startsWith(prefix)) {
          names.put(name.substring(65, 129).toLowerCase(Locale.ROOT));
        }
      }
    }
    return names.toString();
  }

  private static byte[] readFile(File file) throws IOException {
    try (FileInputStream input = new FileInputStream(file)) {
      byte[] bytes = new byte[(int) file.length()];
      int read = 0;
      while (read < bytes.length) {
        int count = input.read(bytes, read, bytes.length - read);
        if (count <= 0) throw new IOException("Incomplete read");
        read += count;
      }
      return bytes;
    }
  }
}
