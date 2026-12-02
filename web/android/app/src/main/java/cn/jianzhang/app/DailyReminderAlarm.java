package cn.jianzhang.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import com.getcapacitor.JSObject;
import java.util.Calendar;

final class DailyReminderAlarm {
    static final int DAILY_ID = 731021;
    static final int TEST_ID = 731022;
    static final String ACTION_DAILY = "cn.jianzhang.app.reminder.DAILY";
    static final String ACTION_TEST = "cn.jianzhang.app.reminder.TEST";
    static final String EXTRA_ID = "reminderId";
    private static final String PREFS = "daily_reminder_private";
    private static final String ENABLED = "enabled";
    private static final String TIME = "time";
    private static final String NEXT_TRIGGER = "next_trigger";
    private static final String SERVER_URL = "server_url";
    private static final String ACCESS_KEY = "access_key";
    private static final String BOOK_ID = "book_id";
    private static final String CURRENCY = "currency";
    private static final String DEFAULT_TIME = "21:00";

    private DailyReminderAlarm() {}

    static SharedPreferences preferences(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean isEnabled(Context context) {
        return preferences(context).getBoolean(ENABLED, false);
    }

    static String time(Context context) {
        return preferences(context).getString(TIME, DEFAULT_TIME);
    }

    static boolean canScheduleExact(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        return manager != null && manager.canScheduleExactAlarms();
    }

    static boolean isValidTime(String value) {
        return value != null && value.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]");
    }

    static long nextDailyTrigger(String value, long now) {
        if (!isValidTime(value)) throw new IllegalArgumentException("提醒时间格式无效");
        Calendar next = Calendar.getInstance();
        next.setTimeInMillis(now);
        next.set(Calendar.HOUR_OF_DAY, Integer.parseInt(value.substring(0, 2)));
        next.set(Calendar.MINUTE, Integer.parseInt(value.substring(3, 5)));
        next.set(Calendar.SECOND, 0);
        next.set(Calendar.MILLISECOND, 0);
        if (next.getTimeInMillis() <= now) next.add(Calendar.DATE, 1);
        return next.getTimeInMillis();
    }

    static JSObject setSchedule(Context context, boolean enabled, String time) {
        if (!isValidTime(time)) throw new IllegalArgumentException("请选择有效的 24 小时制时间");
        if (enabled && !canScheduleExact(context)) throw new SecurityException("请允许简账使用精确闹钟");
        // Permission revocation may immediately kill the process. Finish persistence before
        // reporting success so the saved schedule survives without an Activity pause callback.
        if (!preferences(context).edit().putBoolean(ENABLED, enabled).putString(TIME, time).commit()) {
            throw new IllegalStateException("无法保存提醒设置");
        }
        cancel(context, DAILY_ID, ACTION_DAILY);
        if (enabled) scheduleNextDaily(context);
        return status(context);
    }

    static void syncSource(Context context, String serverUrl, String accessKey, String bookId, String currency) {
        preferences(context).edit()
            .putString(SERVER_URL, serverUrl == null ? "" : serverUrl)
            .putString(ACCESS_KEY, accessKey == null ? "" : accessKey)
            .putString(BOOK_ID, bookId == null ? "" : bookId)
            .putString(CURRENCY, currency == null ? "" : currency)
            .commit();
    }

    static void restoreDaily(Context context) {
        if (!isEnabled(context) || !canScheduleExact(context)) return;
        cancel(context, DAILY_ID, ACTION_DAILY);
        scheduleNextDaily(context);
    }

    static void scheduleNextDaily(Context context) {
        long trigger = nextDailyTrigger(time(context), System.currentTimeMillis());
        schedule(context, DAILY_ID, ACTION_DAILY, trigger);
        preferences(context).edit().putLong(NEXT_TRIGGER, trigger).commit();
    }

    static long scheduleTest(Context context) {
        if (!canScheduleExact(context)) throw new SecurityException("请允许简账使用精确闹钟");
        long trigger = System.currentTimeMillis() + 5000L;
        cancel(context, TEST_ID, ACTION_TEST);
        schedule(context, TEST_ID, ACTION_TEST, trigger);
        return trigger;
    }

    private static void schedule(Context context, int id, String action, long trigger) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) throw new IllegalStateException("系统闹钟不可用");
        PendingIntent pending = pendingIntent(context, id, action, false);
        manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pending);
    }

    private static PendingIntent pendingIntent(Context context, int id, String action, boolean existingOnly) {
        Intent intent = new Intent(context, DailyReminderReceiver.class);
        intent.setAction(action);
        intent.putExtra(EXTRA_ID, id);
        int flags = existingOnly ? PendingIntent.FLAG_NO_CREATE : PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(context, id, intent, flags);
    }

    private static void cancel(Context context, int id, String action) {
        PendingIntent pending = pendingIntent(context, id, action, true);
        if (pending == null) return;
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager != null) manager.cancel(pending);
        pending.cancel();
    }

    static JSObject status(Context context) {
        boolean enabled = isEnabled(context);
        PendingIntent pending = pendingIntent(context, DAILY_ID, ACTION_DAILY, true);
        JSObject result = new JSObject();
        result.put("enabled", enabled);
        result.put("time", time(context));
        result.put("scheduled", enabled && canScheduleExact(context) && pending != null);
        result.put("exactAlarm", canScheduleExact(context));
        result.put("nextTrigger", enabled ? preferences(context).getLong(NEXT_TRIGGER, 0L) : 0L);
        return result;
    }
}
