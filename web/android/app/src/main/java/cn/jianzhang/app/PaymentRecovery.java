package cn.jianzhang.app;

import java.util.ArrayList;
import java.util.List;

/** Main-thread coordinator. Requests to Android are asynchronous and may be no-ops. */
final class PaymentRecovery {
    static final long WINDOW = 24 * 60 * 60 * 1000L;
    interface Host {
        boolean canBind();
        boolean connected();
        void bind(boolean reset);
        void after(int ms, Runnable task);
    }
    interface Reply { void finish(boolean success); }

    private final List<Reply> waiters = new ArrayList<>();
    private Host current;
    private int attempt;

    void start(Host host, Reply reply) {
        if (reply != null) waiters.add(reply);
        if (host.connected()) { onConnected(); return; }
        if (!host.canBind()) { cancel(); return; }
        if (current != null) return;
        current = host;
        int id = ++attempt;
        host.bind(false);
        host.after(1500, () -> {
            if (id != attempt) return;
            if (host.connected()) { onConnected(); return; }
            if (!host.canBind()) { cancel(); return; }
            // One bounded retry for a zombie binding, never a timer loop.
            host.bind(true);
            host.after(5000, () -> {
                if (id == attempt) finish(host.connected());
            });
        });
    }

    void onConnected() { finish(true); }
    void cancel() { finish(false); }

    private void finish(boolean success) {
        current = null;
        ++attempt;
        List<Reply> pending = new ArrayList<>(waiters);
        waiters.clear();
        for (Reply reply : pending) reply.finish(success);
    }

    static boolean eligible(String pkg, long posted, long now, long enabledSince) {
        return posted >= Math.max(now - WINDOW, enabledSince) && posted <= now && PaymentParser.source(pkg) != null;
    }
}
