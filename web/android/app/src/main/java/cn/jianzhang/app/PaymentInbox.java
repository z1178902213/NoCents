package cn.jianzhang.app;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.AtomicFile;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/** Keep a bounded, non-backed-up inbox. Only extracted fields go to disk. */
final class PaymentInbox {
    static final String CHANNEL = "payment_drafts";
    static final String OPEN = "cn.jianzhang.app.payment.OPEN";
    static final long TTL = PaymentRecovery.WINDOW;
    private static final int LIMIT = 30;
    // Invalidate work queued before a disable/re-enable, including callbacks still being parsed.
    static volatile int generation;

    private static AtomicFile file(Context c) {
        return new AtomicFile(new File(c.getNoBackupFilesDir(), "payment-drafts.json"));
    }

    private static AtomicFile diagnostic(Context c) {
        return new AtomicFile(new File(c.getNoBackupFilesDir(), "payment-last-result.json"));
    }

    static boolean enabled(Context c) {
        return c.getSharedPreferences("payment-listener", 0).getBoolean("enabled", false);
    }

    static long enabledSince(Context c) {
        return c.getSharedPreferences("payment-listener", 0).getLong("enabledSince", 0);
    }

    static synchronized void setEnabled(Context c, boolean on) throws Exception {
        if (on) channel(c);
        if (enabled(c) != on) {
            generation++;
            c.getSharedPreferences("payment-listener", 0).edit().putBoolean("enabled", on)
                .putLong("enabledSince", on ? System.currentTimeMillis() : 0).apply();
        }
        if (!on) {
            try {
                JSONArray rows = read(c);
                for (int i=0; i<rows.length(); i++) cancel(c, rows.getJSONObject(i));
            } finally {
                diagnostic(c).delete();
                file(c).delete();
            }
        }
    }

    static synchronized JSONObject lastResult(Context c) {
        if (!enabled(c)) return null;
        try {
            JSONObject last = new JSONObject(new String(diagnostic(c).readFully(), StandardCharsets.UTF_8));
            if (last.getLong("at") >= System.currentTimeMillis() - TTL) return last;
            diagnostic(c).delete();
        } catch (Exception ignored) { /* No event yet, or an interrupted write. */ }
        return null;
    }

    private static JSONArray read(Context c) throws Exception {
        AtomicFile store = file(c);
        JSONArray rows;
        try {
            rows = new JSONArray(new String(store.readFully(), StandardCharsets.UTF_8));
        } catch (FileNotFoundException e) { return new JSONArray(); }
        catch (org.json.JSONException e) { store.delete(); return new JSONArray(); }
        long now = System.currentTimeMillis();
        int original = rows.length();
        for (int i=rows.length()-1; i>=0; i--) {
            JSONObject row = rows.getJSONObject(i);
            if (row.optLong("at") < now - TTL) {
                cancel(c, row);
                rows.remove(i);
            }
        }
        if (rows.length() != original) write(store, rows.toString());
        return rows;
    }

    private static void write(AtomicFile store, String value) throws IOException {
        FileOutputStream out = store.startWrite();
        try {
            out.write(value.getBytes(StandardCharsets.UTF_8));
            store.finishWrite(out);
        } catch (IOException e) { store.failWrite(out); throw e; }
    }

    static synchronized JSONArray drafts(Context c) throws Exception {
        if (!enabled(c)) return new JSONArray();
        java.util.List<JSONObject> result = new java.util.ArrayList<>();
        JSONArray rows = read(c);
        for (int i=rows.length()-1; i>=0; i--) {
            JSONObject row = rows.getJSONObject(i);
            if (row.optBoolean("done")) continue;
            row.remove("fingerprint");
            row.remove("purchase");
            row.remove("minute");
            row.remove("aiToken");
            result.add(row);
        }
        // Recovered entries may be older than drafts received live.
        java.util.Collections.sort(result, (a, b) -> Long.compare(b.optLong("at"), a.optLong("at")));
        return new JSONArray(result);
    }

    static synchronized void finish(Context c, String id) throws Exception {
        JSONArray rows = read(c);
        for (int i=0; i<rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            if (!id.equals(row.optString("id"))) continue;
            cancel(c,row);
            // Briefly retain the deduplication key if the originating app updates its notification.
            if (row.optBoolean("sample")) rows.remove(i);
            else rows.put(i, new JSONObject().put("done",true).put("at",row.getLong("at"))
                .put("fingerprint",row.optString("fingerprint")).put("purchase",row.optString("purchase"))
                .put("minute",row.optString("minute")));
            write(file(c), rows.toString());
            return;
        }
    }

    private static void cancel(Context c, JSONObject row) {
        try {
            if (row.has("id")) NotificationManagerCompat.from(c).cancel(row.optString("id"), 1);
        } catch (RuntimeException ignored) { /* Still erase the local draft. */ }
    }

    static JSONObject fields(PaymentParser parsed, long at, boolean sample) throws Exception {
        return new JSONObject().put("id",UUID.randomUUID().toString()).put("at",at)
            .put("transactionTime",parsed.transactionTime).put("transactionDay",parsed.transactionDay)
            .put("source",parsed.source).put("type",parsed.type).put("amount",parsed.amount)
            .put("merchant",parsed.merchant).put("account",parsed.account).put("sample",sample);
    }

    static synchronized String receive(Context c, PaymentEvent event, long at, String key, boolean sample, int session, boolean replay) {
        if (session != generation || !enabled(c)) return "disabled";
        String outcome;
        try {
            if (at < System.currentTimeMillis() - TTL) return "expired";
            outcome = event == null ? "invalid" : event.draft == null ? event.reason : add(c, event.draft, at, key, sample, replay);
        } catch (Exception ignored) { outcome = "failed"; }
        if (!sample && !(replay && "duplicate".equals(outcome))) {
            try {
                JSONObject last = lastResult(c);
                if (last != null && last.optLong("at") > at) return outcome;
                write(diagnostic(c), new JSONObject().put("at", at).put("reason",
                    replay && "posted".equals(outcome) ? "recovered" : outcome).toString());
            } catch (Exception ignored) { /* Diagnostics must never interrupt delivery. */ }
        }
        return outcome;
    }

    private static String add(Context c, PaymentParser parsed, long at, String key, boolean sample, boolean replay) throws Exception {
        JSONArray rows = read(c);
        PaymentIdentity identity = new PaymentIdentity(key, parsed);
        int evict = -1;
        for (int i = 0; i < rows.length(); i++) {
            JSONObject item = rows.getJSONObject(i);
            if (item.optBoolean("sample")) {
                if (sample) { cancel(c, item); rows.remove(i--); }
                else evict = i;
                continue;
            }
            if (sample) continue;
            PaymentIdentity prior = new PaymentIdentity(item.optString("fingerprint"), item.optString("purchase"), item.optString("minute"));
            if (identity.matches(prior, at - item.getLong("at"))) return "duplicate";
            if (evict == -1 && item.optBoolean("done")) evict = i;
        }
        JSONObject row = fields(parsed, at, sample);
        if (!sample) row.put("fingerprint",identity.update).put("purchase",identity.purchase)
            .put("minute",identity.minute).put("aiToken",UUID.randomUUID().toString());
        if (rows.length() >= LIMIT) {
            if (sample || (replay && evict < 0)) return "full";
            int index = Math.max(0, evict);
            cancel(c, rows.getJSONObject(index));
            rows.remove(index);
        }
        write(file(c), rows.put(row).toString());
        try { return post(c, row, replay); }
        catch (RuntimeException ignored) { return "sendFailed"; }
    }

    static synchronized boolean aiAllowed(Context c, String id, String token) throws Exception {
        if (!enabled(c) || token == null || token.isEmpty()) return false;
        JSONArray rows = read(c);
        for (int i=0; i<rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            if (id.equals(row.optString("id")) && token.equals(row.optString("aiToken"))) return true;
        }
        return false;
    }

    static void channel(Context c) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "通知记账", NotificationManager.IMPORTANCE_HIGH);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            c.getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }

    static boolean appDisplay(Context c) {
        return (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(c, android.Manifest.permission.POST_NOTIFICATIONS)
            == PackageManager.PERMISSION_GRANTED) && NotificationManagerCompat.from(c).areNotificationsEnabled();
    }

    static boolean channelBlocked(Context c) {
        if (Build.VERSION.SDK_INT < 26) return false;
        NotificationChannel channel = c.getSystemService(NotificationManager.class).getNotificationChannel(CHANNEL);
        return channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }

    private static PendingIntent open(Context c, String id, String aiToken) {
        boolean ai = aiToken != null;
        Intent intent = new Intent(c,MainActivity.class).setAction(OPEN)
            .putExtra("draft",id).putExtra("ai",ai).putExtra("aiToken", aiToken)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        // The identifier keeps multiple drafts and both choices independent, including on Android 6.
        intent.setData(android.net.Uri.parse(PaymentOpens.uri(id, ai)));
        return PendingIntent.getActivity(c,0,intent,PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static String post(Context c, JSONObject row, boolean replay) {
        channel(c);
        NotificationManagerCompat manager = NotificationManagerCompat.from(c);
        if (!appDisplay(c) || channelBlocked(c)) return "blocked";
        String id = row.optString("id");
        PendingIntent local = open(c,id,null);
        String title = (row.optBoolean("sample") ? "示例 · " : "") + row.optString("source")
            + ("refund".equals(row.optString("type")) ? " 退款 ¥" : " 支出 ¥") + row.optString("amount");
        String merchant = row.optString("merchant");
        NotificationCompat.Builder builder = new NotificationCompat.Builder(c,CHANNEL)
            .setSmallIcon(R.drawable.ic_reminder).setContentTitle(title)
            .setContentText(merchant.isEmpty() ? "点按用本机填写，核对后再入账" : merchant + " · 点按填写")
            .setContentIntent(local).setAutoCancel(true)
            .setWhen(row.optLong("at")).setSilent(replay)
            .setTimeoutAfter(Math.max(1L, row.optLong("at") + TTL - System.currentTimeMillis()))
            .setOnlyAlertOnce(true).setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .addAction(0,"本机填写",local);
        if (!row.optBoolean("sample")) builder.addAction(0,"AI 填写",open(c,id,row.optString("aiToken")));
        manager.notify(id,1,builder.build());
        return "posted";
    }
}
