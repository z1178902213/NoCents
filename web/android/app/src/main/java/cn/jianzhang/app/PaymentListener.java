package cn.jianzhang.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.UUID;

public final class PaymentListener extends NotificationListenerService {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    static volatile boolean connected;
    private static final String TEST_CHANNEL = "payment_listener_check";
    private static final String TEST_TAG = "payment_sample";
    private static final String TEST_BANK = "com.bankcomm.Bankcomm";
    private static final String TEST_BODY = "尾号1234储蓄卡在示例咖啡店消费人民币18.50元，余额100.00元";

    static void sample(Context c) throws Exception {
        if (!connected || !PaymentInbox.enabled(c)) {
            PaymentParser parsed = PaymentParser.parse(TEST_BANK,"交易提醒",TEST_BODY);
            PaymentInbox.add(c,parsed,System.currentTimeMillis(),UUID.randomUUID().toString(),true);
            return;
        }
        // Exercise the actual system callback without requiring a real payment.
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel probe = new NotificationChannel(TEST_CHANNEL,"通知接收测试",NotificationManager.IMPORTANCE_LOW);
            c.getSystemService(NotificationManager.class).createNotificationChannel(probe);
        }
        NotificationManagerCompat.from(c).notify(TEST_TAG,2,new NotificationCompat.Builder(c,TEST_CHANNEL)
            .setSmallIcon(R.drawable.ic_reminder).setContentTitle("示例 · 交易提醒").setContentText(TEST_BODY)
            .setSilent(true).setTimeoutAfter(6000).setVisibility(NotificationCompat.VISIBILITY_PRIVATE).build());
    }

    @Override public void onListenerConnected() { connected = true; }
    @Override public void onListenerDisconnected() { connected = false; }
    @Override public void onDestroy() {
        connected = false;
        worker.shutdown();
        super.onDestroy();
    }

    @Override public void onNotificationPosted(StatusBarNotification event) {
        if (event == null || !PaymentInbox.enabled(this)) return;
        boolean sample = event.getPackageName().equals(getPackageName()) && TEST_TAG.equals(event.getTag()) && event.getId()==2;
        if (!sample && PaymentParser.source(event.getPackageName()) == null) return;
        Notification n = event.getNotification();
        if (n == null || n.extras == null || (n.flags & (Notification.FLAG_GROUP_SUMMARY | Notification.FLAG_ONGOING_EVENT)) != 0) return;
        try {
            Bundle extras = n.extras;
            CharSequence title = extras.getCharSequence(Notification.EXTRA_TITLE,"");
            CharSequence body = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
            if (body == null || body.length() == 0) body = extras.getCharSequence(Notification.EXTRA_TEXT,"");
            if (title.length() > 120 || body.length() > 800) return;
            final String pkg = sample ? TEST_BANK : event.getPackageName();
            final String key = sample ? UUID.randomUUID().toString() : event.getKey();
            final String name = title.toString(), text = body.toString();
            final long at = event.getPostTime();
            worker.execute(() -> {
                try {
                    PaymentParser draft = PaymentParser.parse(pkg,name,text);
                    if (draft != null) PaymentInbox.add(this,draft,at,key,sample);
                    if (sample) NotificationManagerCompat.from(this).cancel(TEST_TAG,2);
                } catch (Exception ignored) { /* Never log notification contents. */ }
            });
        } catch (RuntimeException ignored) { /* Malformed extras from another app. */ }
    }
}
