package cn.jianzhang.app;

import android.content.res.Configuration;
import android.graphics.Color;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SystemAppearance")
public class SystemAppearancePlugin extends Plugin {
    private JSObject appearance(Configuration config) {
        JSObject result = new JSObject();
        result.put("dark", (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES);
        return result;
    }

    @PluginMethod public void current(PluginCall call) {
        call.resolve(appearance(getContext().getResources().getConfiguration()));
    }

    @Override protected void handleOnConfigurationChanged(Configuration config) {
        notifyListeners("changed", appearance(config));
    }

    @SuppressWarnings("deprecation")
    @PluginMethod public void setBars(PluginCall call) {
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark"));
        getActivity().runOnUiThread(() -> {
            Window window = getActivity().getWindow();
            int background = dark ? Color.rgb(17, 17, 19) : Color.WHITE;
            window.setStatusBarColor(background);
            window.setNavigationBarColor(background);
            window.getDecorView().setBackgroundColor(background);
            getBridge().getWebView().setBackgroundColor(background);
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
            controller.setAppearanceLightStatusBars(!dark);
            controller.setAppearanceLightNavigationBars(!dark);
            call.resolve();
        });
    }
}
