package io.github.feiyu001.codesip;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.List;

// Read-only access to generated exports under cacheDir/codesip-share. Other apps
// only receive the specific content URI handed to the system share sheet.
public final class ShareProvider extends ContentProvider {
  @Override
  public boolean onCreate() {
    return true;
  }

  private File resolve(Uri uri) throws FileNotFoundException {
    Context context = getContext();
    if (context == null) throw new FileNotFoundException("no context");
    List<String> segments = uri.getPathSegments();
    if (segments == null || segments.size() != 2) throw new FileNotFoundException("path");
    String directory = segments.get(0);
    String name = segments.get(1);
    if (!directory.matches("[a-f0-9-]{36}")) throw new FileNotFoundException("directory");
    if (!AssetPolicy.validName(name)) throw new FileNotFoundException("name");
    File root = new File(context.getCacheDir(), "codesip-share");
    File target = new File(new File(root, directory), name);
    try {
      String rootPath = root.getCanonicalPath() + File.separator;
      if (!target.getCanonicalPath().startsWith(rootPath)) throw new FileNotFoundException("escape");
    } catch (IOException error) {
      throw new FileNotFoundException("canonical");
    }
    if (!target.isFile()) throw new FileNotFoundException("missing");
    return target;
  }

  @Override
  public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
    if (mode != null && !mode.equals("r") && !mode.equals("rb"))
      throw new FileNotFoundException("read only");
    File file = resolve(uri);
    return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
  }

  @Override
  public String getType(Uri uri) {
    try {
      return AssetPolicy.shareMime(resolve(uri).getName());
    } catch (FileNotFoundException error) {
      return null;
    }
  }

  @Override
  public String[] getStreamTypes(Uri uri, String mimeTypeFilter) {
    String type = getType(uri);
    if (type == null) return null;
    if (mimeTypeFilter == null || mimeTypeFilter.isEmpty() || mimeTypeFilter.equals("*/*")
        || mimeTypeFilter.equals(type)) {
      return new String[]{type};
    }
    if (mimeTypeFilter.endsWith("/*")) {
      String prefix = mimeTypeFilter.substring(0, mimeTypeFilter.length() - 1);
      if (type.startsWith(prefix)) return new String[]{type};
    }
    return null;
  }

  @Override
  public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs,
      String sortOrder) {
    File file;
    try {
      file = resolve(uri);
    } catch (FileNotFoundException error) {
      return null;
    }
    String[] columns = projection != null ? projection
        : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
    MatrixCursor cursor = new MatrixCursor(columns, 1);
    Object[] row = new Object[columns.length];
    for (int index = 0; index < columns.length; index++) {
      if (OpenableColumns.DISPLAY_NAME.equals(columns[index])) row[index] = file.getName();
      else if (OpenableColumns.SIZE.equals(columns[index])) row[index] = file.length();
      else if ("mime_type".equals(columns[index])) row[index] = AssetPolicy.shareMime(file.getName());
      else row[index] = null;
    }
    cursor.addRow(row);
    return cursor;
  }

  @Override
  public Uri insert(Uri uri, ContentValues values) {
    return null;
  }

  @Override
  public int delete(Uri uri, String selection, String[] selectionArgs) {
    return 0;
  }

  @Override
  public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
    return 0;
  }
}
