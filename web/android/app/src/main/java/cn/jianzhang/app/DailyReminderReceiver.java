package cn.jianzhang.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Build;
import android.os.PowerManager;
import android.widget.RemoteViews;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.math.BigDecimal;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

public class DailyReminderReceiver extends BroadcastReceiver {
    private static final String CHANNEL_ID = "daily_bookkeeping_reminder";
    private static final String GENERIC_REMINDER = "记得记录今天的收支";
    private static final String EMPTY_REMINDER = "今天还没记账，记一笔吧";
    private static final int MAX_RESPONSE_BYTES = 512 * 1024;

    @Override public void onReceive(Context context, Intent intent) {
        final int id = intent.getIntExtra(DailyReminderAlarm.EXTRA_ID, DailyReminderAlarm.DAILY_ID);
        final boolean daily = DailyReminderAlarm.ACTION_DAILY.equals(intent.getAction());
        if (daily) {
            if (!DailyReminderAlarm.isEnabled(context)) return;
            try {
                DailyReminderAlarm.scheduleNextDaily(context);
            } catch (Exception ignored) {
                // A permission change does not prevent posting this already-triggered reminder.
            }
        }
        PendingResult pendingResult = goAsync();
        PowerManager powerManager = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        PowerManager.WakeLock wakeLock = powerManager == null ? null : powerManager.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK, "jianzhang:daily-reminder");
        if (wakeLock != null) wakeLock.acquire(15000L);
        Context appContext = context.getApplicationContext();
        PowerManager.WakeLock finalWakeLock = wakeLock;
        new Thread(() -> {
            try {
                postReminder(appContext, id, daily);
            } finally {
                if (finalWakeLock != null && finalWakeLock.isHeld()) finalWakeLock.release();
                pendingResult.finish();
            }
        }, "daily-reminder").start();
    }

    private static void postReminder(Context context, int id, boolean daily) {
        TodaySummary summary = null;
        try {
            summary = fetchTodaySummary(context);
        } catch (Exception ignored) {
            // Failed current-day reads must not display stale or invented zero totals.
        }
        createChannel(context);
        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        if (!manager.areNotificationsEnabled()) return;
        String income = summary == null ? "" : totalsLine(summary, true);
        String expense = summary == null ? "" : totalsLine(summary, false);
        String content = summary == null ? GENERIC_REMINDER
            : summary.count > 0 ? income + "\n" + expense : EMPTY_REMINDER;
        Intent open = new Intent(context, MainActivity.class);
        open.setAction(DailyReminderPlugin.ACTION_OPEN);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        open.putExtra(DailyReminderAlarm.EXTRA_ID, id);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent openIntent = PendingIntent.getActivity(context, id, open, pendingFlags);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_reminder)
            .setColor(Color.rgb(47, 107, 205))
            .setContentTitle(daily ? "今日记账" : "测试提醒")
            .setContentText(content)
            .setContentIntent(openIntent)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT);
        if (summary != null && summary.count > 0) {
            // Android 15 strips foreground color spans from standard text. RemoteViews retain
            // separate semantic colors while the system still supplies its normal app header.
            builder.setStyle(new NotificationCompat.DecoratedCustomViewStyle())
                .setCustomContentView(totalsView(context, income, expense, false))
                .setCustomBigContentView(totalsView(context, income, expense, true));
        }
        try {
            manager.notify(id, builder.build());
        } catch (SecurityException ignored) {
            // Access can be revoked between checking and posting.
        }
    }

    private static RemoteViews totalsView(Context context, String income, String expense, boolean expanded) {
        RemoteViews view = new RemoteViews(context.getPackageName(), R.layout.notification_daily_totals);
        view.setTextViewText(R.id.reminder_income, income);
        view.setTextViewText(R.id.reminder_expense, expense);
        view.setInt(R.id.reminder_income, "setMaxLines", expanded ? 6 : 1);
        view.setInt(R.id.reminder_expense, "setMaxLines", expanded ? 6 : 1);
        return view;
    }

    private static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "每日记账提醒", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription("按设定时间提醒记录当天收支");
        manager.createNotificationChannel(channel);
    }

    private static String totalsLine(TodaySummary summary, boolean income) {
        StringBuilder text = new StringBuilder(income ? "今日收入 " : "今日支出 ");
        boolean first = true;
        for (Map.Entry<String, Totals> entry : summary.currencies.entrySet()) {
            if (!first) text.append(" / ");
            first = false;
            text.append(signedMoney(income ? entry.getValue().income : entry.getValue().expense,
                entry.getKey(), income ? "+" : "−"));
        }
        return text.toString();
    }

    private static String signedMoney(BigDecimal value, String currency, String positiveSign) {
        String sign = value.signum() < 0 ? ("−".equals(positiveSign) ? "+" : "−") : positiveSign;
        DecimalFormat format = new DecimalFormat("#,##0.00", DecimalFormatSymbols.getInstance(Locale.ROOT));
        format.setMaximumFractionDigits(Math.max(2, value.stripTrailingZeros().scale()));
        return sign + currencySymbol(currency) + format.format(value.abs());
    }

    private static String currencySymbol(String currency) {
        if ("CNY".equals(currency)) return "¥";
        if ("JPY".equals(currency)) return "JPY ";
        if ("USD".equals(currency)) return "$";
        if ("HKD".equals(currency)) return "HK$";
        if ("EUR".equals(currency)) return "€";
        if ("GBP".equals(currency)) return "£";
        return currency + " ";
    }

    private static TodaySummary fetchTodaySummary(Context context) throws Exception {
        SharedPreferences preferences = DailyReminderAlarm.preferences(context);
        String server = preferences.getString("server_url", "");
        String bookId = preferences.getString("book_id", "");
        String accessKey = preferences.getString("access_key", "");
        String currency = preferences.getString("currency", "");
        if (server == null || server.isEmpty() || bookId == null || bookId.isEmpty()
            || currency == null || currency.isEmpty()) return null;
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date());
        String encodedBook = URLEncoder.encode(bookId, "UTF-8").replace("+", "%20");
        URL url = new URL(server + "/api/books/" + encodedBook + "/records?start=" + today + "&end=" + today);
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        try {
            connection.setConnectTimeout(4000);
            connection.setReadTimeout(4000);
            connection.setRequestMethod("GET");
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Cache-Control", "no-cache");
            if (accessKey != null && !accessKey.isEmpty()) connection.setRequestProperty("X-Access-Key", accessKey);
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) return null;
            String body;
            try (InputStream input = connection.getInputStream()) {
                body = readBounded(input);
            }
            JSONArray records = new JSONArray(body);
            Map<String, Totals> totals = new LinkedHashMap<>();
            for (int index = 0; index < records.length(); index++) {
                JSONObject record = records.getJSONObject(index);
                String kind = record.getString("type");
                if ("transfer".equals(kind)) continue;
                String unit = record.getString("currency");
                Totals values = totals.get(unit);
                if (values == null) { values = new Totals(); totals.put(unit, values); }
                BigDecimal amount = new BigDecimal(record.getString("amount"));
                if ("income".equals(kind)) values.income = values.income.add(amount);
                else if ("refund".equals(kind)) values.expense = values.expense.subtract(amount);
                else if ("expense".equals(kind)) values.expense = values.expense.add(amount);
                else throw new IllegalArgumentException("Unknown record type");
            }
            Map<String, Totals> ordered = new LinkedHashMap<>();
            if (totals.containsKey(currency)) ordered.put(currency, totals.remove(currency));
            ordered.putAll(totals);
            if (ordered.isEmpty()) ordered.put(currency, new Totals());
            return new TodaySummary(records.length(), ordered);
        } finally {
            connection.disconnect();
        }
    }

    private static String readBounded(InputStream input) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (output.size() + count > MAX_RESPONSE_BYTES) throw new IllegalStateException("Response too large");
            output.write(buffer, 0, count);
        }
        return output.toString("UTF-8");
    }

    private static final class Totals {
        BigDecimal income = BigDecimal.ZERO;
        BigDecimal expense = BigDecimal.ZERO;
    }
    private static final class TodaySummary {
        final int count;
        final Map<String, Totals> currencies;
        TodaySummary(int count, Map<String, Totals> currencies) {
            this.count = count;
            this.currencies = currencies;
        }
    }
}
