package cn.jianzhang.app;

import android.content.ContentResolver;
import android.database.Cursor;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import com.getcapacitor.JSObject;
import java.io.IOException;
import java.io.InputStream;

/** Read hints from the granted original URI only. The uploaded filename is always synthetic. */
final class ReceiptMetadata {
    private ReceiptMetadata() {}

    // A document/cloud provider can reject a projection containing even one unknown column.
    private static String column(ContentResolver resolver, Uri uri, String name) {
        try (Cursor rows = resolver.query(uri, new String[] {name}, null, null, null)) {
            if (rows != null && rows.moveToFirst()) {
                int index = rows.getColumnIndex(name);
                if (index >= 0 && !rows.isNull(index)) return rows.getString(index);
            }
        } catch (RuntimeException ignored) {}
        return null;
    }

    private static long timestamp(ContentResolver resolver, Uri uri, String name) {
        try {
            return Long.parseLong(column(resolver, uri, name));
        } catch (NumberFormatException ignored) {
            return 0;
        }
    }

    static JSObject describe(ContentResolver resolver, Uri uri, String prefix, int index) {
        if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) return null;
        String mime = resolver.getType(uri);
        if (mime == null || !mime.startsWith("image/")) return null;
        String extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
        JSObject metadata = new JSObject();
        long taken = timestamp(resolver, uri, MediaStore.Images.ImageColumns.DATE_TAKEN);
        if (taken > 0) metadata.put("takenAt", taken);
        metadata.put("displayName", column(resolver, uri, OpenableColumns.DISPLAY_NAME));
        long modified = timestamp(resolver, uri, MediaStore.MediaColumns.DATE_MODIFIED);
        if (modified > 0 && modified <= Long.MAX_VALUE / 1000) metadata.put("modifiedAt", modified * 1000);
        return new JSObject()
            .put("name", prefix + index + "." + (extension == null ? "img" : extension))
            .put("mime", mime)
            .put("metadata", metadata);
    }

    static void readExif(JSObject image, InputStream input) {
        if (Build.VERSION.SDK_INT < 24 || input == null) return;
        try {
            String original = new ExifInterface(input).getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL);
            if (original != null && original.length() >= 10) {
                // EXIF carries the camera's local wall clock. Keep it even across time zones.
                String day = original.substring(0, 10).replace(':', '-');
                JSObject metadata = image.getJSObject("metadata").put("exifDay", day);
                if (original.length() >= 16 && original.charAt(10) == ' ') {
                    String time = original.substring(11, 16);
                    if (time.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]")) metadata.put("exifTime", time);
                }
                image.put("metadata", metadata);
            }
        } catch (IOException | RuntimeException ignored) {}
    }
}
