package cn.jianzhang.app;

import android.content.Intent;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "DailyReminder")
public class DailyReminderPlugin extends Plugin {
    static final String ACTION_OPEN = "cn.jianzhang.app.reminder.OPEN";
    private static boolean openRequested;

    @Override public void load() {
        super.load();
        captureOpenIntent(getActivity().getIntent(), false);
        try {
            DailyReminderAlarm.restoreDaily(getContext());
        } catch (Exception ignored) {
            // Status is exposed to the settings screen after launch.
        }
    }

    @Override protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (captureOpenIntent(intent, true)) {
            notifyListeners("openRequested", new JSObject(), true);
        }
    }

    private static synchronized boolean captureOpenIntent(Intent intent, boolean notify) {
        if (intent == null || !ACTION_OPEN.equals(intent.getAction())) return false;
        openRequested = true;
        // Avoid replaying a consumed launch action after activity recreation.
        intent.setAction(Intent.ACTION_MAIN);
        intent.removeExtra(DailyReminderAlarm.EXTRA_ID);
        return notify;
    }

    @PluginMethod public void setSchedule(PluginCall call) {
        String time = call.getString("time", "21:00");
        boolean enabled = call.getBoolean("enabled", false);
        try {
            call.resolve(DailyReminderAlarm.setSchedule(getContext(), enabled, time));
        } catch (SecurityException error) {
            call.reject(error.getMessage(), "EXACT_ALARM_DENIED", error);
        } catch (Exception error) {
            call.reject(error.getMessage(), null, error);
        }
    }

    @PluginMethod public void getStatus(PluginCall call) {
        call.resolve(DailyReminderAlarm.status(getContext()));
    }

    @PluginMethod public void syncSource(PluginCall call) {
        DailyReminderAlarm.syncSource(
            getContext(), call.getString("serverUrl", ""),
            call.getString("accessKey", ""), call.getString("bookId", ""),
            call.getString("currency", ""));
        call.resolve();
    }

    @PluginMethod public void scheduleTest(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("fireAt", DailyReminderAlarm.scheduleTest(getContext()));
            call.resolve(result);
        } catch (SecurityException error) {
            call.reject(error.getMessage(), "EXACT_ALARM_DENIED", error);
        } catch (Exception error) {
            call.reject(error.getMessage(), null, error);
        }
    }

    @PluginMethod public void consumeOpenRequest(PluginCall call) {
        boolean open;
        synchronized (DailyReminderPlugin.class) {
            open = openRequested;
            openRequested = false;
        }
        JSObject result = new JSObject();
        result.put("open", open);
        call.resolve(result);
    }

    @PluginMethod public void openNotificationSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("无法打开系统通知设置", null, error);
        }
    }
}
