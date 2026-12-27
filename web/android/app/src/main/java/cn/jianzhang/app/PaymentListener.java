package cn.jianzhang.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;

public final class PaymentListener extends NotificationListenerService {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    static volatile boolean connected;
    private static long retryAfter;
    private static final String TEST_BANK = "com.bankcomm.Bankcomm";
    private static final String TEST_BODY = "尾号1234储蓄卡在示例咖啡店消费人民币18.50元，余额100.00元";

    static ComponentName component(Context c) { return new ComponentName(c, PaymentListener.class); }

    static boolean access(Context c) {
        if (Build.VERSION.SDK_INT >= 27) {
            try { return c.getSystemService(NotificationManager.class).isNotificationListenerAccessGranted(component(c)); }
            catch (RuntimeException ignored) { /* Try the support library on older vendor builds. */ }
        }
        return NotificationManagerCompat.getEnabledListenerPackages(c).contains(c.getPackageName());
    }

    // Android may disconnect an authorized listener. Never try to acquire access in code.
    static synchronized boolean reconnect(Context c) {
        if (connected || !PaymentInbox.enabled(c)) return false;
        try {
            if (!PaymentProbe.canRebind(Build.VERSION.SDK_INT, true, access(c), connected)) return false;
            long now = SystemClock.elapsedRealtime();
            if (now < retryAfter) return true;
            retryAfter = now + 5000;
            requestRebind(component(c));
            return true;
        } catch (RuntimeException ignored) {
            retryAfter = 0;
            return false;
        }
    }

    static JSONObject preview() throws Exception {
        return PaymentInbox.fields(PaymentParser.parse(TEST_BANK, "交易提醒", TEST_BODY), System.currentTimeMillis(), true);
    }

    interface Reply { void complete(String error); }
    private static final class Check {
        final PaymentProbe probe;
        final Reply reply;
        Check(Context c, Reply reply) { this.probe = new PaymentProbe(c.getPackageName()); this.reply = reply; }
    }
    private static final AtomicReference<Check> pending = new AtomicReference<>();

    static void sample(Context context, Reply reply) {
        Context c = context.getApplicationContext();
        String error = PaymentProbe.blocked(PaymentInbox.enabled(c), access(c), connected,
            PaymentInbox.appDisplay(c) && !PaymentInbox.channelBlocked(c));
        if (error != null) { reply.complete(error); return; }
        Check check = new Check(c, reply);
        if (!pending.compareAndSet(null, check)) { reply.complete("正在测试通知通道"); return; }
        try {
            PaymentInbox.channel(c);
            // The same channel as real drafts. A separate muted probe channel would give false failures.
            NotificationManagerCompat.from(c).notify(check.probe.tag, PaymentProbe.ID,
                new NotificationCompat.Builder(c, PaymentInbox.CHANNEL)
                    .setSmallIcon(R.drawable.ic_reminder).setContentTitle("示例 · 交易提醒").setContentText(TEST_BODY)
                    .setSilent(true).setTimeoutAfter(7000).setVisibility(NotificationCompat.VISIBILITY_PRIVATE).build());
            new Handler(Looper.getMainLooper()).postDelayed(() -> finishTest(c, check,
                "未收到系统回调，请检查通知使用范围，或重新授权"), 7000);
        } catch (RuntimeException ignored) { finishTest(c, check, "无法发送测试通知，请检查通知设置"); }
    }

    private static void finishTest(Context c, Check check, String error) {
        if (check == null || !pending.compareAndSet(check, null)) return;
        try { NotificationManagerCompat.from(c).cancel(check.probe.tag, PaymentProbe.ID); }
        catch (RuntimeException ignored) { /* The probe also expires on its own. */ }
        check.reply.complete(error);
    }

    static void cancelTest(Context c) { finishTest(c, pending.get(), "通知测试已中止"); }

    @Override public void onListenerConnected() {
        connected = true;
        PaymentDraftsPlugin.changed();
    }

    @Override public void onListenerDisconnected() {
        connected = false;
        cancelTest(this);
        PaymentDraftsPlugin.changed();
        reconnect(this);
    }

    @Override public void onDestroy() {
        if (connected) onListenerDisconnected();
        worker.shutdown();
        super.onDestroy();
    }

    @Override public void onNotificationPosted(StatusBarNotification event) {
        int session = PaymentInbox.generation;
        if (event == null || !PaymentInbox.enabled(this)) return;
        String pkg = event.getPackageName();
        Check check = pending.get();
        boolean sample = check != null && check.probe.claim(pkg, event.getTag(), event.getId());
        if (!sample && PaymentParser.source(pkg) == null) return;
        Notification notice = event.getNotification();
        if (notice == null || (notice.flags & (Notification.FLAG_GROUP_SUMMARY | Notification.FLAG_ONGOING_EVENT)) != 0) return;
        final long at = event.getPostTime();
        final String key = event.getKey();
        try {
            worker.execute(() -> {
                if (session != PaymentInbox.generation || !PaymentInbox.enabled(this)) return;
                if (sample && check != pending.get()) return;
                PaymentEvent parsed = extract(sample ? TEST_BANK : pkg, notice);
                String outcome = PaymentInbox.receive(this, parsed, at, key, sample, session);
                if (sample) {
                    String error = "posted".equals(outcome) ? null : "full".equals(outcome)
                        ? "已收到测试通知，草稿已满，请先处理一条" : "已收到测试通知，未能发送示例草稿";
                    finishTest(this, check, error);
                }
                PaymentDraftsPlugin.changed();
            });
        } catch (RuntimeException ignored) { /* Service was destroyed before scheduling. */ }
    }

    private static PaymentEvent extract(String pkg, Notification notice) {
        try {
            Bundle extras = notice.extras == null ? Bundle.EMPTY : notice.extras;
            if (Notification.CATEGORY_SOCIAL.equals(notice.category) || extras.containsKey(Notification.EXTRA_MESSAGES)
                || extras.containsKey(Notification.EXTRA_MESSAGING_PERSON)
                || "android.app.Notification$MessagingStyle".equals(extras.getString(Notification.EXTRA_TEMPLATE))) {
                return PaymentEvent.ignored();
            }
            return PaymentEvent.read(pkg, extras.getCharSequence(Notification.EXTRA_TITLE),
                extras.getCharSequence(Notification.EXTRA_TITLE_BIG), extras.getCharSequence(Notification.EXTRA_TEXT),
                extras.getCharSequence(Notification.EXTRA_BIG_TEXT), extras.getCharSequence(Notification.EXTRA_SUB_TEXT),
                extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT),
                extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES), Notification.CATEGORY_MESSAGE.equals(notice.category));
        } catch (RuntimeException ignored) { return null; } // Malformed extras, never log notification contents.
    }
}
