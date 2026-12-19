package cn.jianzhang.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "ReceiptShare")
public class ReceiptSharePlugin extends Plugin {
    static final Object LOCK = new Object();
    static boolean shareFailed;

    static void discardCopies(JSONArray pending, File directory) {
        for (int i = 0; i < pending.length(); i++) {
            JSONObject item = pending.optJSONObject(i);
            if (item == null) continue;
            File copy = new File(item.optString("path", ""));
            if (directory.equals(copy.getParentFile())) copy.delete();
        }
    }

    @PluginMethod public void pick(PluginCall call) {
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= 33) {
                intent = new Intent(MediaStore.ACTION_PICK_IMAGES)
                    .putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, MediaStore.getPickImagesMaxLimit());
            } else {
                intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            }
            startActivityForResult(call, intent.setType("image/*"), "picked");
        } catch (RuntimeException error) {
            call.resolve(new JSObject().put("useFile", true));
        }
    }

    @ActivityCallback private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        getBridge().execute(() -> {
            ContentResolver resolver = getContext().getContentResolver();
            JSArray images = new JSArray();
            try {
                ClipData selected = data.getClipData();
                int count = selected == null ? 1 : selected.getItemCount();
                for (int i = 0; i < count; i++) {
                    Uri uri = selected == null ? data.getData() : selected.getItemAt(i).getUri();
                    JSObject image = ReceiptMetadata.describe(resolver, uri, "相册图片-", i + 1);
                    if (image == null) {
                        call.reject("无法读取所选图片");
                        return;
                    }
                    try (InputStream input = resolver.openInputStream(uri)) {
                        ReceiptMetadata.readExif(image, input);
                    } catch (IOException | RuntimeException ignored) {}
                    images.put(image.put("uri", uri.toString()));
                }
                call.resolve(new JSObject().put("images", images));
            } catch (RuntimeException error) {
                call.reject("无法读取所选图片");
            }
        });
    }

    private static byte[] readBytes(File file) throws Exception {
        try (FileInputStream input = new FileInputStream(file);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16384];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return output.toByteArray();
        }
    }

    @PluginMethod public void consume(PluginCall call) {
        new Thread(() -> {
            synchronized (LOCK) {
                JSArray images = new JSArray();
                File manifest = new File(getContext().getCacheDir(), "receipt-share/pending.json");
                JSONArray pending = new JSONArray();
                try {
                    if (shareFailed) throw new IOException("Incomplete share");
                    if (manifest.exists()) {
                        pending = new JSONArray(new String(readBytes(manifest), StandardCharsets.UTF_8));
                        if (!manifest.delete() || pending.length() == 0) throw new IOException("Invalid share");
                        for (int i = 0; i < pending.length(); i++) {
                            JSONObject item = pending.getJSONObject(i);
                            File file = new File(item.getString("path"));
                            if (file.length() == 0) throw new IOException("Missing receipt");
                            JSObject image = new JSObject();
                            image.put("name", item.getString("name"));
                            image.put("mime", item.getString("mime"));
                            image.put("metadata", item.optJSONObject("metadata"));
                            image.put("data", Base64.encodeToString(readBytes(file), Base64.NO_WRAP));
                            images.put(image);
                        }
                    }
                    JSObject result = new JSObject();
                    result.put("images", images);
                    call.resolve(result);
                } catch (Exception error) {
                    call.reject("无法读取分享的图片，请从相册重新选择", error);
                } finally {
                    shareFailed = false;
                    manifest.delete();
                    discardCopies(pending, manifest.getParentFile());
                }
            }
        }).start();
    }
}
