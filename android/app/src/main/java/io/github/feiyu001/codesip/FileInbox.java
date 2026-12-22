package io.github.feiyu001.codesip;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.text.Normalizer;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

// Process-wide inbox shared by the reader activity and the local-reader preview.
// An externally opened file is staged in `current` for preview; handing it to
// the library moves it to `importing`, where the main reader reads it in chunks.
final class FileInbox {
  static final int REQUEST_SAVE = 43;
  private static final int SHARE_COUNT_LIMIT = 12;
  private static final int SHARE_BYTES_LIMIT = 64 * 1024 * 1024;

  static final class ReceivedFile {
    final String id;
    final String name;
    final byte[] bytes;

    ReceivedFile(String id, String name, byte[] bytes) {
      this.id = id;
      this.name = name;
      this.bytes = bytes;
    }

    String info() {
      try {
        JSONObject info = new JSONObject();
        info.put("id", id);
        info.put("name", name);
        info.put("size", bytes.length);
        return info.toString();
      } catch (Exception error) {
        return "";
      }
    }
  }

  private Context context;
  private PageState appPage;
  private PageState readerPage;
  private WeakReference<Activity> host = new WeakReference<>(null);
  private int generation = 0;
  private String error = "";
  private boolean loading = false;
  private ReceivedFile current;
  private ReceivedFile importing;
  private volatile String shareStatus = "";
  private boolean shareBusy = false;
  private int outgoing = 0;
  private long sharedBytes = 0;
  private byte[] pendingSaveBytes;
  private String pendingSaveName;

  void init(Context value) {
    context = value.getApplicationContext();
  }

  synchronized void attachApp(PageState page) {
    appPage = page;
  }

  synchronized void detachApp(PageState page) {
    if (appPage == page) appPage = null;
  }

  synchronized void attachReader(PageState page) {
    readerPage = page;
  }

  synchronized void detachReader(PageState page) {
    if (readerPage == page) readerPage = null;
  }

  void attachHost(Activity activity) {
    host = new WeakReference<>(activity);
  }

  void detachHost(Activity activity) {
    if (host.get() == activity) host = new WeakReference<>(null);
  }

  private void notifyChanged() {
    PageState app;
    PageState reader;
    synchronized (this) {
      app = appPage;
      reader = readerPage;
    }
    // Notifications contain no path, URI, filename or document bytes. Both pages
    // re-read through the origin-checked bridge.
    if (app != null) app.notifyFilesChanged();
    if (reader != null) reader.notifyFilesChanged();
  }

  void receive(final Uri uri) {
    final int started;
    synchronized (this) {
      started = ++generation;
      loading = true;
      error = "";
      current = null;
      importing = null;
    }
    notifyChanged();
    new Thread(() -> {
      try {
        ContentResolver resolver = context.getContentResolver();
        String name = displayName(resolver, uri);
        if (name == null) throw new IOException("name");
        name = Normalizer.normalize(name, Normalizer.Form.NFC);
        if (!AssetPolicy.validName(name)) throw new IOException("type");
        byte[] bytes = readLimited(resolver, uri, AssetPolicy.fileLimit(name));
        synchronized (this) {
          if (started == generation) current = new ReceivedFile(UUID.randomUUID().toString(), name, bytes);
        }
      } catch (Exception failure) {
        synchronized (this) {
          if (started == generation) error = "无法读取文件，请检查格式、大小和访问权限";
        }
      } finally {
        synchronized (this) {
          if (started == generation) loading = false;
        }
        notifyChanged();
      }
    }, "codesip-inbox").start();
  }

  synchronized String snapshot() {
    try {
      JSONObject data = new JSONObject();
      data.put("error", error);
      data.put("loading", loading);
      if (current != null) {
        JSONObject file = new JSONObject();
        file.put("id", current.id);
        file.put("name", current.name);
        file.put("size", current.bytes.length);
        data.put("file", file);
      }
      return data.toString();
    } catch (Exception failure) {
      return "{}";
    }
  }

  synchronized String pendingImport() {
    return importing == null ? "" : importing.info();
  }

  synchronized boolean acknowledge(String id) {
    if (importing == null || id == null || !importing.id.equals(id)) return false;
    importing = null;
    return true;
  }

  void close() {
    synchronized (this) {
      generation++;
      current = null;
      loading = false;
      error = "";
    }
    notifyChanged();
  }

  boolean openLibrary(String id) {
    synchronized (this) {
      if (current == null || id == null || !current.id.equals(id)) return false;
      importing = current;
      current = null;
    }
    notifyChanged();
    return true;
  }

  String read(String id, int offset, boolean cloud) {
    ReceivedFile file;
    synchronized (this) {
      file = cloud ? importing : current;
    }
    if (file == null || id == null || !file.id.equals(id)) return "";
    if (offset < 0 || offset >= file.bytes.length || offset % AssetPolicy.CHUNK != 0) return "";
    int length = Math.min(AssetPolicy.CHUNK, file.bytes.length - offset);
    return Base64.encodeToString(Arrays.copyOfRange(file.bytes, offset, offset + length),
        Base64.NO_WRAP);
  }

  String shareStatus() {
    return shareStatus;
  }

  boolean shareText(String request) {
    if (request == null || request.length() > AssetPolicy.TEXT_LIMIT * 4 / 3 + 1024) return false;
    final String name;
    final byte[] bytes;
    try {
      JSONObject data = new JSONObject(request);
      name = data.optString("name", "");
      String encoded = data.optString("data", "");
      if (!AssetPolicy.validName(name) || name.toLowerCase(Locale.ROOT).endsWith(".zip")) return false;
      if (encoded.length() % 4 != 0 || !encoded.matches("[A-Za-z0-9+/]*={0,2}")) return false;
      bytes = encoded.isEmpty() ? new byte[0] : Base64.decode(encoded, Base64.DEFAULT);
      if (bytes.length > AssetPolicy.TEXT_LIMIT) return false;
    } catch (Exception error) {
      return false;
    }
    return startShare(new ReceivedFile(UUID.randomUUID().toString(), name, bytes));
  }

  boolean share(String id) {
    ReceivedFile file;
    synchronized (this) {
      file = current;
    }
    if (file == null || id == null || !file.id.equals(id)) return false;
    return startShare(file);
  }

  private boolean startShare(final ReceivedFile file) {
    synchronized (this) {
      if (shareBusy) return false;
      if (outgoing >= SHARE_COUNT_LIMIT || sharedBytes + file.bytes.length > SHARE_BYTES_LIMIT)
        return false;
      shareBusy = true;
      shareStatus = "opening";
    }
    try {
      // Each export has its own directory, never overwrites a source and is kept
      // until the next launch so dismissing the chooser cannot race the receiver.
      File root = new File(context.getCacheDir(), "codesip-share");
      File directory = new File(root, UUID.randomUUID().toString());
      if (!directory.mkdirs()) throw new IOException("share directory");
      File target = new File(directory, file.name);
      try (FileOutputStream output = new FileOutputStream(target)) {
        output.write(file.bytes);
      }
      final Activity activity = host.get();
      if (activity == null || activity.isFinishing() || activity.isDestroyed())
        throw new IOException("no host");
      final Uri uri = new Uri.Builder().scheme("content")
          .authority(context.getPackageName() + ".share")
          .appendPath(directory.getName()).appendPath(file.name).build();
      final String mime = AssetPolicy.shareMime(file.name);
      synchronized (this) {
        outgoing++;
        sharedBytes += file.bytes.length;
      }
      activity.runOnUiThread(() -> {
        try {
          Intent send = new Intent(Intent.ACTION_SEND);
          send.setType(mime);
          send.putExtra(Intent.EXTRA_STREAM, uri);
          send.putExtra(Intent.EXTRA_TITLE, file.name);
          send.putExtra(Intent.EXTRA_SUBJECT, file.name);
          ClipData clip = ClipData.newUri(context.getContentResolver(), file.name, uri);
          send.setClipData(clip);
          send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
          try {
            List<ResolveInfo> targets = context.getPackageManager()
                .queryIntentActivities(send, PackageManager.MATCH_DEFAULT_ONLY);
            for (ResolveInfo info : targets) {
              if (info.activityInfo != null && info.activityInfo.packageName != null) {
                try {
                  context.grantUriPermission(info.activityInfo.packageName, uri,
                      Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (RuntimeException ignored) {
                }
              }
            }
          } catch (RuntimeException ignored) {
          }
          Intent chooser = Intent.createChooser(send, file.name);
          chooser.setClipData(clip);
          chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
          activity.startActivity(chooser);
          shareStatus = "shown";
        } catch (RuntimeException failure) {
          shareStatus = "error";
        } finally {
          synchronized (FileInbox.this) {
            shareBusy = false;
          }
        }
      });
      return true;
    } catch (IOException | RuntimeException failure) {
      synchronized (this) {
        shareBusy = false;
        shareStatus = "error";
      }
      return false;
    }
  }

  // Saves a page-generated blob through the system document picker, used by
  // exports such as the reading assistant's configuration JSON.
  boolean saveText(String name, String encoded) {
    if (name == null || encoded == null || !AssetPolicy.validName(name)) return false;
    if (name.toLowerCase(Locale.ROOT).endsWith(".zip")) return false;
    if (encoded.length() % 4 != 0 || !encoded.matches("[A-Za-z0-9+/]*={0,2}")) return false;
    final byte[] bytes;
    try {
      bytes = encoded.isEmpty() ? new byte[0] : Base64.decode(encoded, Base64.DEFAULT);
    } catch (IllegalArgumentException error) {
      return false;
    }
    if (bytes.length > AssetPolicy.TEXT_LIMIT) return false;
    final Activity activity = host.get();
    if (activity == null || activity.isFinishing() || activity.isDestroyed()) return false;
    synchronized (this) {
      if (pendingSaveBytes != null) return false;
      pendingSaveBytes = bytes;
      pendingSaveName = name;
    }
    activity.runOnUiThread(() -> {
      try {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(AssetPolicy.shareMime(name));
        intent.putExtra(Intent.EXTRA_TITLE, name);
        activity.startActivityForResult(intent, REQUEST_SAVE);
      } catch (RuntimeException failure) {
        synchronized (FileInbox.this) {
          pendingSaveBytes = null;
          pendingSaveName = null;
        }
      }
    });
    return true;
  }

  boolean handleActivityResult(int requestCode, int resultCode, Intent data) {
    if (requestCode != REQUEST_SAVE) return false;
    final byte[] bytes;
    synchronized (this) {
      bytes = pendingSaveBytes;
      pendingSaveBytes = null;
      pendingSaveName = null;
    }
    if (bytes == null || resultCode != Activity.RESULT_OK || data == null || data.getData() == null)
      return true;
    final Uri uri = data.getData();
    new Thread(() -> {
      try (OutputStream output = context.getContentResolver().openOutputStream(uri, "w")) {
        if (output == null) return;
        output.write(bytes);
        output.flush();
      } catch (IOException | RuntimeException ignored) {
        // The picker already closed; a failed write leaves no partial target.
      }
    }, "codesip-save").start();
    return true;
  }

  void cleanup() {
    new Thread(() -> {
      try {
        File root = new File(context.getCacheDir(), "codesip-share");
        File[] directories = root.listFiles();
        if (directories == null) return;
        long cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L;
        for (File directory : directories) {
          if (!directory.getName().matches("[a-f0-9-]{36}")) continue;
          if (directory.lastModified() >= cutoff) continue;
          File[] files = directory.listFiles();
          if (files != null) {
            for (File file : files) file.delete();
          }
          directory.delete();
        }
      } catch (RuntimeException ignored) {
        // Only generated exports are cleanup targets; never user files.
      }
    }, "codesip-share-cleanup").start();
  }

  private static String displayName(ContentResolver resolver, Uri uri) {
    try (android.database.Cursor cursor = resolver.query(uri,
        new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
      if (cursor != null && cursor.moveToFirst()) {
        int column = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
        if (column >= 0) {
          String name = cursor.getString(column);
          if (name != null && !name.isEmpty()) return name;
        }
      }
    } catch (RuntimeException ignored) {
    }
    String last = uri.getLastPathSegment();
    if (last == null) return null;
    int cut = last.lastIndexOf('/');
    return cut >= 0 ? last.substring(cut + 1) : last;
  }

  private static byte[] readLimited(ContentResolver resolver, Uri uri, int limit) throws IOException {
    try (InputStream input = resolver.openInputStream(uri)) {
      if (input == null) throw new IOException("stream");
      ByteArrayOutputStream output = new ByteArrayOutputStream();
      byte[] buffer = new byte[16384];
      int total = 0;
      int read;
      while ((read = input.read(buffer)) != -1) {
        if (read <= 0) continue;
        total += read;
        if (total > limit) throw new IOException("size");
        output.write(buffer, 0, read);
      }
      return output.toByteArray();
    }
  }
}
