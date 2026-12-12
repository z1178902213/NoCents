package cn.jianzhang.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;

/** Reads only the photo selected by the user. No gallery permission or file copy. */
@CapacitorPlugin(name = "AvatarPhoto")
public class AvatarPhotoPlugin extends Plugin {
    @PluginMethod
    public void pick(PluginCall call) {
        if (Build.VERSION.SDK_INT < 28) {
            call.resolve(new JSObject().put("useFile", true));
            return;
        }
        Intent intent = Build.VERSION.SDK_INT >= 33
            ? new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*")
            : new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
        try {
            startActivityForResult(call, intent, "picked");
        } catch (RuntimeException error) {
            call.resolve(new JSObject().put("useFile", true));
        }
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
            call.reject("无法读取照片，请重新选择");
            return;
        }
        getBridge().execute(() -> {
            try {
                if (Build.VERSION.SDK_INT >= 28) {
                    String photo = preview(getContext().getContentResolver(), uri);
                    call.resolve(new JSObject().put("photo", photo));
                } else {
                    call.resolve(new JSObject().put("useFile", true));
                }
            } catch (SecurityException error) {
                call.reject("没有这张照片的读取权限，请重新选择");
            } catch (OutOfMemoryError error) {
                call.reject("处理图片时内存不足，请换一张照片");
            } catch (IOException | RuntimeException error) {
                call.reject("无法解码这张照片，请确认照片已下载或换一张图片");
            }
        });
    }

    @RequiresApi(28)
    static String preview(ContentResolver resolver, Uri uri) throws IOException {
        // Decode at preview resolution, including the photo's EXIF orientation.
        Bitmap decoded = ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri),
            (decoder, info, source) -> {
                int w = info.getSize().getWidth(), h = info.getSize().getHeight();
                float factor = Math.min(1f, 1600f / Math.max(w, h));
                decoder.setTargetSize(Math.max(1, Math.round(w * factor)), Math.max(1, Math.round(h * factor)));
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                decoder.setMemorySizePolicy(ImageDecoder.MEMORY_POLICY_LOW_RAM);
            });
        Bitmap image = decoded;
        try {
            if (decoded.hasAlpha()) {
                image = Bitmap.createBitmap(decoded.getWidth(), decoded.getHeight(), Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(image);
                canvas.drawColor(Color.WHITE);
                canvas.drawBitmap(decoded, 0, 0, null);
            }
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            if (!image.compress(Bitmap.CompressFormat.JPEG, 92, bytes)) throw new IOException();
            return "data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
        } finally {
            if (image != decoded) image.recycle();
            decoded.recycle();
        }
    }
}
