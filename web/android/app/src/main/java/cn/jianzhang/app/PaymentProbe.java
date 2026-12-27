package cn.jianzhang.app;

import java.util.UUID;

/** State for one round trip through Android's own notification listener. */
final class PaymentProbe {
    static final int ID = 2;
    final String tag = "payment_sample_" + UUID.randomUUID();
    private final String owner;
    private boolean claimed;

    PaymentProbe(String owner) { this.owner = owner; }

    synchronized boolean claim(String pkg, String tag, int id) {
        if (claimed || !owner.equals(pkg) || !this.tag.equals(tag) || id != ID) return false;
        claimed = true;
        return true;
    }

    static String blocked(boolean enabled, boolean access, boolean connected, boolean display) {
        if (!enabled) return "请先开启通知记账";
        if (!access) return "请先允许智账使用通知";
        if (!connected) return "监听未连接，请先恢复连接";
        if (!display) return "请先允许智账发送记账通知";
        return null;
    }

    static boolean canRebind(int sdk, boolean enabled, boolean access, boolean connected) {
        return sdk >= 24 && enabled && access && !connected;
    }
}
