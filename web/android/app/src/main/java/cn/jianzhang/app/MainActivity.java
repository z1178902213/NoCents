package cn.jianzhang.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.graphics.Color;
import android.view.View;
import com.getcapacitor.BridgeActivity;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public class MainActivity extends BridgeActivity {
    private final ExecutorService shareWorker = Executors.newSingleThreadExecutor();

    @Override public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ReceiptSharePlugin.class);
        registerPlugin(DailyReminderPlugin.class);
        registerPlugin(LauncherIconPlugin.class);
        registerPlugin(AvatarPhotoPlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.rgb(245, 246, 248));
        getWindow().setNavigationBarColor(Color.WHITE);
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        if (bridge != null) {
            bridge.getWebView().getSettings().setTextZoom(
                Math.round(100 * getResources().getConfiguration().fontScale));
        }
        receiveImages(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        receiveImages(intent);
    }

    @SuppressWarnings("deprecation")
    private void receiveImages(Intent intent) {
        if (intent == null) return;
        ArrayList<Uri> images = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri != null) images.add(uri);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            ArrayList<Uri> uris = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (uris != null) images.addAll(uris);
        }
        if (images.isEmpty()) return;
        // Do not import the same launch intent again after activity recreation.
        intent.setAction(Intent.ACTION_MAIN);
        intent.removeExtra(Intent.EXTRA_STREAM);
        shareWorker.execute(() -> {
            JSONArray pending = new JSONArray();
            File directory = new File(getCacheDir(), "receipt-share");
            directory.mkdirs();
            for (Uri uri : images) {
                String mime = getContentResolver().getType(uri);
                if (mime == null || !mime.startsWith("image/")) continue;
                File target = new File(directory, UUID.randomUUID().toString());
                try (InputStream input = getContentResolver().openInputStream(uri);
                     FileOutputStream output = new FileOutputStream(target)) {
                    if (input == null) continue;
                    byte[] buffer = new byte[16384];
                    int count;
                    while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
                    JSONObject image = new JSONObject();
                    image.put("path", target.getAbsolutePath());
                    image.put("name", "分享图片-" + (pending.length() + 1) + (mime.equals("image/png") ? ".png" : ".jpg"));
                    image.put("mime", mime);
                    pending.put(image);
                } catch (Exception ignored) {
                    target.delete();
                }
            }
            if (pending.length() == 0) return;
            synchronized (ReceiptSharePlugin.LOCK) {
                try (FileOutputStream out = new FileOutputStream(new File(directory, "pending.json"))) {
                    out.write(pending.toString().getBytes(StandardCharsets.UTF_8));
                } catch (Exception ignored) { return; }
            }
            runOnUiThread(() -> {
                if (bridge != null) bridge.triggerWindowJSEvent("jianzhang:share-ready", "{}");
            });
        });
    }
}
