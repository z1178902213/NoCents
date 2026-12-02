package cn.jianzhang.app;

import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "ReceiptShare")
public class ReceiptSharePlugin extends Plugin {
    static final Object LOCK = new Object();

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
                try {
                    if (manifest.exists()) {
                        JSONArray pending = new JSONArray(new String(readBytes(manifest), StandardCharsets.UTF_8));
                        for (int i = 0; i < pending.length(); i++) {
                            JSONObject item = pending.getJSONObject(i);
                            File file = new File(item.getString("path"));
                            if (!file.exists()) continue;
                            JSObject image = new JSObject();
                            image.put("name", item.getString("name"));
                            image.put("mime", item.getString("mime"));
                            image.put("data", Base64.encodeToString(readBytes(file), Base64.NO_WRAP));
                            images.put(image);
                            file.delete();
                        }
                        manifest.delete();
                    }
                    JSObject result = new JSObject();
                    result.put("images", images);
                    call.resolve(result);
                } catch (Exception error) {
                    call.reject("无法读取分享的图片，请从相册重新选择", error);
                }
            }
        }).start();
    }
}
