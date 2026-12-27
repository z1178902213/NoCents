package cn.jianzhang.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.graphics.Color;
import android.view.View;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import org.json.JSONArray;
import java.io.File;
import java.io.FileInputStream;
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
        registerPlugin(SystemAppearancePlugin.class);
        registerPlugin(ReceiptSharePlugin.class);
        registerPlugin(DailyReminderPlugin.class);
        registerPlugin(PaymentDraftsPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(LauncherIconPlugin.class);
        registerPlugin(AvatarPhotoPlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.WHITE);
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
                File target = new File(directory, UUID.randomUUID().toString());
                try {
                    JSObject image = ReceiptMetadata.describe(getContentResolver(), uri, "分享图片-", pending.length() + 1);
                    if (image == null) continue;
                    try (InputStream input = getContentResolver().openInputStream(uri)) {
                        if (input == null) continue;
                        try (FileOutputStream output = new FileOutputStream(target)) {
                            byte[] buffer = new byte[16384];
                            int count;
                            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
                        }
                    }
                    if (target.length() == 0) {
                        target.delete();
                        break;
                    }
                    // Some share grants are one-shot. The copied bytes retain the original EXIF data.
                    try (FileInputStream input = new FileInputStream(target)) {
                        ReceiptMetadata.readExif(image, input);
                    }
                    image.put("path", target.getAbsolutePath());
                    pending.put(image);
                } catch (Exception ignored) {
                    target.delete();
                    break;
                }
            }
            synchronized (ReceiptSharePlugin.LOCK) {
                File manifest = new File(directory, "pending.json");
                ReceiptSharePlugin.shareFailed = pending.length() != images.size();
                if (!ReceiptSharePlugin.shareFailed) {
                    try (FileOutputStream out = new FileOutputStream(manifest)) {
                        out.write(pending.toString().getBytes(StandardCharsets.UTF_8));
                    } catch (Exception ignored) {
                        ReceiptSharePlugin.shareFailed = true;
                    }
                }
                if (ReceiptSharePlugin.shareFailed) {
                    manifest.delete();
                    ReceiptSharePlugin.discardCopies(pending, directory);
                }
            }
            runOnUiThread(() -> {
                if (bridge != null) bridge.triggerWindowJSEvent("jianzhang:share-ready", "{}");
            });
        });
    }
}
