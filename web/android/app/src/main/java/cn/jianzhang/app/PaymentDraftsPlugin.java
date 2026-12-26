package cn.jianzhang.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "PaymentDrafts")
public final class PaymentDraftsPlugin extends Plugin {
    private JSObject pending;

    @Override public void load() {
        super.load();
        capture(getActivity().getIntent());
    }

    @Override protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (capture(intent)) notifyListeners("open",new JSObject(),true);
    }

    private synchronized boolean capture(Intent intent) {
        if (intent == null || !PaymentInbox.OPEN.equals(intent.getAction())) return false;
        String id = intent.getStringExtra("draft");
        boolean ai = intent.getBooleanExtra("ai",false);
        intent.setAction(Intent.ACTION_MAIN).setData(null);
        intent.removeExtra("draft");
        intent.removeExtra("ai");
        if (id == null || id.length() != 36) return false;
        pending = new JSObject();
        pending.put("id", id);
        pending.put("ai", ai);
        return true;
    }

    @PluginMethod public synchronized void take(PluginCall call) {
        JSObject next = pending;
        pending = null;
        call.resolve(next == null ? new JSObject() : next);
    }

    @PluginMethod public void status(PluginCall call) {
        try {
            NotificationManager manager = getContext().getSystemService(NotificationManager.class);
            ComponentName component = new ComponentName(getContext(), PaymentListener.class);
            boolean access = Build.VERSION.SDK_INT >= 27 ? manager.isNotificationListenerAccessGranted(component)
                : NotificationManagerCompat.getEnabledListenerPackages(getContext()).contains(getContext().getPackageName());
            boolean display = NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel channel = manager.getNotificationChannel(PaymentInbox.CHANNEL);
                if (channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE) display = false;
            }
            JSObject state = new JSObject();
            state.put("enabled",PaymentInbox.enabled(getContext()));
            state.put("access",access);
            state.put("connected",PaymentListener.connected);
            state.put("display",display);
            state.put("drafts",PaymentInbox.drafts(getContext()));
            call.resolve(state);
        } catch (Exception ignored) { call.reject("无法读取通知草稿"); }
    }

    @PluginMethod public void setEnabled(PluginCall call) {
        try {
            PaymentInbox.setEnabled(getContext(),call.getBoolean("enabled",false));
            status(call);
        } catch (Exception ignored) { call.reject("修改设置失败"); }
    }

    @PluginMethod public void openAccess(PluginCall call) {
        try {
            Intent list = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            if (Build.VERSION.SDK_INT >= 30) {
                Intent details = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                    .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                        new ComponentName(getContext(),PaymentListener.class).flattenToString());
                try { getActivity().startActivity(details); call.resolve(); return; }
                catch (RuntimeException unsupported) { /* Fall back to the system list. */ }
            }
            getActivity().startActivity(list);
            call.resolve();
        } catch (RuntimeException ignored) { call.reject("请在系统设置中搜索「通知使用权」"); }
    }

    @PluginMethod public void finish(PluginCall call) {
        try {
            PaymentInbox.finish(getContext(),call.getString("id",""));
            call.resolve();
        } catch (Exception ignored) { call.reject("未能移除通知草稿"); }
    }

    @PluginMethod public void sample(PluginCall call) {
        try {
            PaymentListener.sample(getContext());
            call.resolve();
        } catch (Exception ignored) { call.reject("无法发送示例通知"); }
    }
}
