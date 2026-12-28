package cn.jianzhang.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Restore the launcher on upgrade, before the user needs it to open the app. */
public final class LauncherUpgradeReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
            LauncherIconPlugin.current(context);
            PaymentListener.reconnect(context);
        }
    }
}
