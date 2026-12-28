package cn.jianzhang.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name = "PaymentDrafts")
public final class PaymentDraftsPlugin extends Plugin {
    private static final PaymentOpens opens = new PaymentOpens();
    private static volatile WeakReference<PaymentDraftsPlugin> active = new WeakReference<>(null);

    @Override public void load() {
        super.load();
        active = new WeakReference<>(this);
        capture(getActivity().getIntent());
    }

    @Override protected void handleOnResume() {
        super.handleOnResume();
        execute(() -> PaymentListener.reconnect(getContext()));
    }

    @Override protected void handleOnDestroy() {
        if (active.get() == this) active.clear();
        super.handleOnDestroy();
    }

    // Listener service and WebView run in the same app process. Never broadcast a draft.
    static void changed() {
        PaymentDraftsPlugin plugin = active.get();
        if (plugin != null) plugin.execute(() -> {
            if (plugin.hasListeners("changed")) plugin.notifyListeners("changed", new JSObject());
        });
    }

    @Override protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (capture(intent)) notifyListeners("open", new JSObject(), true);
    }

    private boolean capture(Intent intent) {
        if (intent == null || !PaymentInbox.OPEN.equals(intent.getAction())) return false;
        try {
            return opens.capture(intent.getDataString(), intent.getStringExtra("draft"),
                intent.getBooleanExtra("ai", false), intent.getStringExtra("aiToken"));
        } catch (RuntimeException ignored) { return false; }
        finally {
            intent.setAction(Intent.ACTION_MAIN).setData(null);
            intent.removeExtra("draft");
            intent.removeExtra("ai");
            intent.removeExtra("aiToken");
        }
    }

    @PluginMethod public void take(PluginCall call) {
        PaymentOpens.Request next = opens.take();
        JSObject choice = new JSObject();
        if (next != null) {
            choice.put("id", next.id);
            // MainActivity is exported. A caller supplying a draft ID must not opt the user into AI.
            boolean ai = false;
            try { ai = PaymentInbox.aiAllowed(getContext(), next.id, next.aiToken); }
            catch (Exception ignored) { /* Fall back to local filling. */ }
            choice.put("ai", ai);
        }
        call.resolve(choice);
    }

    @PluginMethod public void status(PluginCall call) {
        try {
            Context c = getContext();
            boolean channelBlocked = PaymentInbox.channelBlocked(c);
            JSObject state = new JSObject();
            state.put("enabled", PaymentInbox.enabled(c));
            state.put("access", PaymentListener.access(c));
            state.put("connected", PaymentListener.connected());
            state.put("display", PaymentInbox.appDisplay(c) && !channelBlocked);
            state.put("channelBlocked", channelBlocked);
            state.put("canRebind", Build.VERSION.SDK_INT >= 24);
            state.put("last", PaymentInbox.lastResult(c));
            state.put("drafts", PaymentInbox.drafts(c));
            call.resolve(state);
        } catch (Exception ignored) { call.reject("无法读取通知草稿"); }
    }

    @PluginMethod public void setEnabled(PluginCall call) {
        try {
            boolean enabled = call.getBoolean("enabled", false);
            PaymentInbox.setEnabled(getContext(), enabled);
            if (enabled) {
                if (PaymentListener.connected()) PaymentListener.catchUp(null);
                else PaymentListener.reconnect(getContext());
            } else {
                PaymentListener.stopRecovery();
                opens.take();
                PaymentListener.cancelTest(getContext());
            }
            status(call);
        } catch (Exception ignored) { call.reject("修改设置失败"); }
    }

    @PluginMethod public void reconnect(PluginCall call) {
        PaymentListener.reconnect(getContext(), success -> {
            if (success) call.resolve();
            else call.reject("仍未连接，请在系统里重新授予通知使用权，并允许智账后台运行");
        });
    }

    @PluginMethod public void catchUp(PluginCall call) {
        PaymentListener.catchUp(added -> {
            if (added == -2) call.reject("本机草稿已满，请先处理一条再补查");
            else if (added < 0) call.reject("无法读取当前通知，请检查通知使用权和后台运行设置");
            else {
                JSObject result = new JSObject();
                result.put("added", added);
                call.resolve(result);
            }
        });
    }

    @PluginMethod public void openAccess(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                Intent details = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                    .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                        PaymentListener.component(getContext()).flattenToString());
                try { getActivity().startActivity(details); call.resolve(); return; }
                catch (RuntimeException unsupported) { /* Fall back to the system list. */ }
            }
            getActivity().startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
            call.resolve();
        } catch (RuntimeException ignored) { call.reject("请在系统设置中搜索「通知使用权」"); }
    }

    @PluginMethod public void openAppSettings(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName())));
            call.resolve();
        } catch (RuntimeException ignored) { call.reject("请在系统的应用管理里允许智账自启动和后台运行"); }
    }

    @PluginMethod public void openNotifications(PluginCall call) {
        Context c = getContext();
        String pkg = c.getPackageName();
        if (Build.VERSION.SDK_INT >= 26) {
            if (PaymentInbox.appDisplay(c) && PaymentInbox.channelBlocked(c)) {
                try {
                    getActivity().startActivity(new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, pkg).putExtra(Settings.EXTRA_CHANNEL_ID, PaymentInbox.CHANNEL));
                    call.resolve();
                    return;
                } catch (RuntimeException ignored) { /* Try app settings. */ }
            }
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, pkg));
                call.resolve();
                return;
            } catch (RuntimeException ignored) { /* Try app details. */ }
        }
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg)));
            call.resolve();
        } catch (RuntimeException ignored) { call.reject("请在系统设置中允许智账发送通知"); }
    }

    @PluginMethod public void finish(PluginCall call) {
        try {
            PaymentInbox.finish(getContext(),call.getString("id",""));
            call.resolve();
        } catch (Exception ignored) { call.reject("未能移除通知草稿"); }
    }

    @PluginMethod public void preview(PluginCall call) {
        try { call.resolve(JSObject.fromJSONObject(PaymentListener.preview())); }
        catch (Exception ignored) { call.reject("无法打开本机示例"); }
    }

    @PluginMethod public void sample(PluginCall call) {
        try {
            PaymentListener.sample(getContext(), error -> {
                if (error == null) call.resolve();
                else call.reject(error);
            });
        } catch (Exception ignored) { call.reject("无法发送测试通知"); }
    }
}
