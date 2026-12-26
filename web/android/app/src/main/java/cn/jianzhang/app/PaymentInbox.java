package cn.jianzhang.app;

import android.app.*;
import android.content.*;
import android.os.Build;
import android.util.AtomicFile;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/** Keep a bounded, non-backed-up inbox. Only extracted fields go to disk. */
final class PaymentInbox {
    static final String CHANNEL = "payment_drafts";
    static final String OPEN = "cn.jianzhang.app.payment.OPEN";
    static final long TTL = 24 * 60 * 60 * 1000L;
    private static final int LIMIT = 30;
    private static AtomicFile file(Context c) {
        return new AtomicFile(new File(c.getNoBackupFilesDir(), "payment-drafts.json"));
    }

    static boolean enabled(Context c) {
        return c.getSharedPreferences("payment-listener", 0).getBoolean("enabled", false);
    }

    static synchronized void setEnabled(Context c, boolean on) throws Exception {
        c.getSharedPreferences("payment-listener", 0).edit().putBoolean("enabled", on).apply();
        if (!on) {
            JSONArray rows = read(c);
            for (int i=0; i<rows.length(); i++) cancel(c, rows.getJSONObject(i));
            file(c).delete();
        }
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
        if (rows.length() != original) write(c, rows);
        return rows;
    }

    private static void write(Context c, JSONArray rows) throws IOException {
        AtomicFile store = file(c);
        FileOutputStream out = store.startWrite();
        try {
            out.write(rows.toString().getBytes(StandardCharsets.UTF_8));
            store.finishWrite(out);
        } catch (IOException e) { store.failWrite(out); throw e; }
    }

    static synchronized JSONArray drafts(Context c) throws Exception {
        JSONArray result = new JSONArray(), rows = read(c);
        for (int i=rows.length()-1; i>=0; i--) {
            JSONObject row = rows.getJSONObject(i);
            if (!row.optBoolean("done")) result.put(row);
        }
        return result;
    }

    static synchronized void finish(Context c, String id) throws Exception {
        JSONArray rows = read(c);
        for (int i=0; i<rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            if (!id.equals(row.optString("id"))) continue;
            cancel(c,row);
            // Briefly retain the deduplication key if the originating app updates its notification.
            rows.put(i, new JSONObject().put("done",true).put("at",row.getLong("at"))
                .put("fingerprint",row.optString("fingerprint")));
            write(c, rows);
            return;
        }
    }

    private static void cancel(Context c, JSONObject row) {
        if (row.has("id")) NotificationManagerCompat.from(c).cancel(row.optString("id"), 1);
    }

    static synchronized void add(Context c, PaymentParser parsed, long at, String key, boolean sample) throws Exception {
        if (!sample && (!enabled(c) || at < System.currentTimeMillis() - TTL)) return;
        JSONArray rows = read(c);
        String fingerprint = UUID.nameUUIDFromBytes((key + "|" + parsed.amount + "|" + parsed.type
            + "|" + parsed.merchant).getBytes(StandardCharsets.UTF_8)).toString();
        for (int i=0; i<rows.length(); i++) {
            JSONObject item = rows.getJSONObject(i);
            if (fingerprint.equals(item.optString("fingerprint"))
                && Math.abs(at - item.getLong("at")) < 90_000L) return;
        }
        String id = UUID.randomUUID().toString();
        JSONObject row = new JSONObject().put("id",id).put("at",at).put("fingerprint",fingerprint)
            .put("transactionTime",parsed.transactionTime).put("transactionDay",parsed.transactionDay)
            .put("source",parsed.source).put("type",parsed.type).put("amount",parsed.amount)
            .put("merchant",parsed.merchant).put("account",parsed.account).put("sample",sample);
        if (rows.length() >= LIMIT) { cancel(c,rows.getJSONObject(0)); rows.remove(0); }
        write(c, rows.put(row));
        post(c,row);
    }

    static void channel(Context c) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "通知记账", NotificationManager.IMPORTANCE_HIGH);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            c.getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }

    private static PendingIntent open(Context c, String id, boolean ai) {
        Intent intent = new Intent(c,MainActivity.class).setAction(OPEN)
            .putExtra("draft",id).putExtra("ai",ai)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        // The identifier keeps multiple drafts and both choices independent, including on Android 6.
        intent.setData(android.net.Uri.parse("zz-payment://draft/" + id + (ai ? "/ai" : "/local")));
        return PendingIntent.getActivity(c,0,intent,PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void post(Context c, JSONObject row) {
        channel(c);
        NotificationManagerCompat manager = NotificationManagerCompat.from(c);
        if (!manager.areNotificationsEnabled()) return;
        String id = row.optString("id");
        PendingIntent local = open(c,id,false);
        String title = (row.optBoolean("sample") ? "示例 · " : "") + row.optString("source")
            + ("refund".equals(row.optString("type")) ? " 退款 ¥" : " 支出 ¥") + row.optString("amount");
        String merchant = row.optString("merchant");
        NotificationCompat.Builder builder = new NotificationCompat.Builder(c,CHANNEL)
            .setSmallIcon(R.drawable.ic_reminder).setContentTitle(title)
            .setContentText(merchant.isEmpty() ? "点按用本机填写，核对后再入账" : merchant + " · 点按填写")
            .setContentIntent(local).setAutoCancel(true).setTimeoutAfter(TTL)
            .setOnlyAlertOnce(true).setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .addAction(0,"本机填写",local)
            .addAction(0,"AI 填写",open(c,id,true));
        manager.notify(id,1,builder.build());
    }
}
