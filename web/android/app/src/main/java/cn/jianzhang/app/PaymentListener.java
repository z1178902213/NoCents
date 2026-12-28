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
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final PaymentRecovery recovery = new PaymentRecovery();
    private static volatile PaymentListener live;
    private static volatile long retryAfter;
    static boolean connected() { return live != null; }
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

    // Recheck both permissions before each attempt, including the delayed repair.
    static void reconnect(Context context) { reconnect(context, null); }

    static void reconnect(Context context, PaymentRecovery.Reply reply) {
        Context c = context.getApplicationContext();
        main.post(() -> {
            if (reply == null && (connected() || SystemClock.elapsedRealtime() < retryAfter)) return;
            if (!PaymentInbox.enabled(c) || !access(c)) {
                if (reply != null) reply.finish(false);
                return;
            }
            recovery.start(new PaymentRecovery.Host() {
                public boolean connected() { return PaymentListener.connected(); }
                public boolean canBind() {
                    return PaymentProbe.canRebind(Build.VERSION.SDK_INT, PaymentInbox.enabled(c), access(c), connected());
                }
                public void after(int ms, Runnable task) { main.postDelayed(task, ms); }
                public void bind(boolean reset) {
                    retryAfter = SystemClock.elapsedRealtime() + 10000;
                    ComponentName listener = component(c);
                    // requestRebind alone can leave an authorized but dead system binding untouched.
                    // Only unbind our own component; immediately undo the snooze even on a vendor error.
                    try {
                        if (reset && Build.VERSION.SDK_INT >= 34) requestUnbind(listener);
                    } catch (RuntimeException ignored) {
                        // Retry a regular bind below on systems that reject this operation.
                    } finally {
                        try { if (Build.VERSION.SDK_INT >= 24) requestRebind(listener); }
                        catch (RuntimeException ignored) { /* A missing callback will time out. */ }
                    }
                }
            }, reply);
        });
    }

    static void stopRecovery() {
        main.post(() -> { retryAfter = 0; recovery.cancel(); });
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
        String error = PaymentProbe.blocked(PaymentInbox.enabled(c), access(c), connected(),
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
        super.onListenerConnected();
        live = this;
        main.post(() -> { if (live == this) recovery.onConnected(); });
        PaymentDraftsPlugin.changed();
        catchUp(null);
    }

    @Override public void onListenerDisconnected() {
        super.onListenerDisconnected();
        if (live != this) return;
        live = null;
        cancelTest(this);
        PaymentDraftsPlugin.changed();
        // A fast death just after binding still needs a retry when the cooldown expires.
        Context c = getApplicationContext();
        main.postDelayed(() -> reconnect(c), Math.max(0, retryAfter - SystemClock.elapsedRealtime()));
    }

    @Override public void onDestroy() {
        if (live == this) onListenerDisconnected();
        worker.shutdown();
        super.onDestroy();
    }

    interface ReplayReply { void finish(int added); }
    static void catchUp(ReplayReply reply) {
        PaymentListener service = live;
        int session = PaymentInbox.generation;
        if (service != null) {
            try {
                service.worker.execute(() -> {
                    int count = service.replay(session);
                    if (reply != null) reply.finish(count);
                });
                return;
            } catch (RuntimeException ignored) { /* Service was destroyed. */ }
        }
        if (reply != null) reply.finish(-1);
    }

    private int replay(int session) {
        if (live != this || session != PaymentInbox.generation || !PaymentInbox.enabled(this) || !access(this)) return -1;
        try {
            StatusBarNotification[] active = getActiveNotifications();
            if (active == null) return -1;
            long now = System.currentTimeMillis(), since = PaymentInbox.enabledSince(this);
            java.util.Arrays.sort(active, (a, b) -> Long.compare(a.getPostTime(), b.getPostTime()));
            int added = 0;
            boolean full = false;
            for (StatusBarNotification event : active) {
                if (live != this || session != PaymentInbox.generation) return -1;
                if (!PaymentRecovery.eligible(event.getPackageName(), event.getPostTime(), now, since)) continue;
                String result = process(event, session, null, true);
                if ("posted".equals(result) || "sendFailed".equals(result) || "blocked".equals(result)) added++;
                if ("full".equals(result)) full = true;
            }
            PaymentDraftsPlugin.changed();
            return full && added == 0 ? -2 : added;
        } catch (RuntimeException ignored) { return -1; } // Never log another app's notification.
    }

    @Override public void onNotificationPosted(StatusBarNotification event) {
        int session = PaymentInbox.generation;
        if (event == null || !PaymentInbox.enabled(this)) return;
        Check check = pending.get();
        boolean sample = check != null && check.probe.claim(event.getPackageName(), event.getTag(), event.getId());
        if (!sample && PaymentParser.source(event.getPackageName()) == null) return;
        try {
            worker.execute(() -> {
                String outcome = process(event, session, sample ? check : null, false);
                if (sample) {
                    String error = "posted".equals(outcome) ? null : "full".equals(outcome)
                        ? "已收到测试通知，草稿已满，请先处理一条" : "已收到测试通知，未能发送示例草稿";
                    finishTest(this, check, error);
                }
                if (outcome != null) PaymentDraftsPlugin.changed();
            });
        } catch (RuntimeException ignored) { /* Service was destroyed before scheduling. */ }
    }

    private String process(StatusBarNotification event, int session, Check sample, boolean replay) {
        if (session != PaymentInbox.generation || !PaymentInbox.enabled(this)) return null;
        if (sample != null && sample != pending.get()) return null;
        Notification notice = event.getNotification();
        if (notice == null || (notice.flags & (Notification.FLAG_GROUP_SUMMARY | Notification.FLAG_ONGOING_EVENT)) != 0) return null;
        PaymentEvent parsed = extract(sample == null ? event.getPackageName() : TEST_BANK, notice);
        return PaymentInbox.receive(this, parsed, event.getPostTime(), event.getKey(), sample != null, session, replay);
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
