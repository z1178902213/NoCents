package cn.jianzhang.app;

import android.content.ComponentName;
import android.content.pm.PackageManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(name = "LauncherIcon")
public class LauncherIconPlugin extends Plugin {
    private static final String[] ICONS = { "female", "male", "classic" };
    private static final int ON = PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
    private static final int OFF = PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
    private static final int KEEP_RUNNING = PackageManager.DONT_KILL_APP;

    private ComponentName alias(String icon) {
        // The QA package has an applicationId suffix, but the alias names stay the same.
        String name = "cn.jianzhang.app.Launcher" + Character.toUpperCase(icon.charAt(0)) + icon.substring(1);
        return new ComponentName(getContext(), name);
    }

    private String current(PackageManager pm) {
        for (String icon : ICONS) {
            int state = pm.getComponentEnabledSetting(alias(icon));
            if (state == ON || (state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && "female".equals(icon))) {
                return icon;
            }
        }
        throw new IllegalStateException("No enabled launcher icon");
    }

    private void resolve(PluginCall call, String icon) {
        JSObject data = new JSObject();
        data.put("icon", icon);
        call.resolve(data);
    }

    @PluginMethod
    public void getIcon(PluginCall call) {
        try {
            resolve(call, current(getContext().getPackageManager()));
        } catch (RuntimeException e) {
            call.reject("读取图标失败", e);
        }
    }

    @PluginMethod
    public synchronized void setIcon(PluginCall call) {
        String next = call.getString("icon");
        if (!java.util.Arrays.asList(ICONS).contains(next)) {
            call.reject("无效图标");
            return;
        }
        PackageManager pm = getContext().getPackageManager();
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                List<PackageManager.ComponentEnabledSetting> changes = new ArrayList<>();
                for (String icon : ICONS) {
                    changes.add(new PackageManager.ComponentEnabledSetting(
                        alias(icon), icon.equals(next) ? ON : OFF, KEEP_RUNNING));
                }
                pm.setComponentEnabledSettings(changes);
            } else {
                // Enable first. Even if the old launcher can't be removed, a valid entry remains.
                String previous = current(pm);
                pm.setComponentEnabledSetting(alias(next), ON, KEEP_RUNNING);
                try {
                    for (String icon : ICONS) {
                        if (!icon.equals(next)) pm.setComponentEnabledSetting(alias(icon), OFF, KEEP_RUNNING);
                    }
                } catch (RuntimeException e) {
                    pm.setComponentEnabledSetting(alias(previous), ON, KEEP_RUNNING);
                    if (!previous.equals(next)) pm.setComponentEnabledSetting(alias(next), OFF, KEEP_RUNNING);
                    throw e;
                }
            }
            resolve(call, current(pm));
        } catch (RuntimeException e) {
            call.reject("切换图标失败", e);
        }
    }
}
