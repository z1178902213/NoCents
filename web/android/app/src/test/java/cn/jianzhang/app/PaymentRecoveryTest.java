package cn.jianzhang.app;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import static org.junit.Assert.*;

public class PaymentRecoveryTest {
    static class Host implements PaymentRecovery.Host {
        boolean enabled = true, connected = false, allowed = true;
        int sdk = 37;
        ArrayDeque<Runnable> later = new ArrayDeque<>();
        List<String> calls = new ArrayList<>();
        public boolean canBind() { return PaymentProbe.canRebind(sdk, enabled, allowed, connected); }
        public boolean connected() { return connected; }
        public void bind(boolean reset) { calls.add(reset && sdk >= 34 ? "reset" : "bind"); }
        public void after(int ms, Runnable task) { later.add(task); }
    }

    @Test public void requestedIsNotConnectedAndOnlyOneRecoveryRuns() {
        Host phone = new Host();
        PaymentRecovery repair = new PaymentRecovery();
        List<Boolean> results = new ArrayList<>();
        repair.start(phone, null);
        repair.start(phone, results::add);
        assertTrue(results.isEmpty());
        assertEquals("[bind]", phone.calls.toString());
        phone.later.remove().run();
        assertEquals("[bind, reset]", phone.calls.toString());
        assertTrue(results.isEmpty());
        phone.connected = true;
        repair.onConnected();
        while (!phone.later.isEmpty()) phone.later.remove().run();
        assertEquals("[true]", results.toString());
    }

    @Test public void timeoutAndRevocationCannotReportSuccessOrResetPermissions() {
        for (int sdk : new int[]{23, 30, 34, 37}) {
            Host phone = new Host();
            phone.sdk = sdk;
            PaymentRecovery repair = new PaymentRecovery();
            List<Boolean> results = new ArrayList<>();
            repair.start(phone, results::add);
            while (!phone.later.isEmpty()) phone.later.remove().run();
            assertEquals("[false]", results.toString());
            assertEquals(sdk < 24 ? "[]" : sdk < 34 ? "[bind, bind]" : "[bind, reset]", phone.calls.toString());
        }
        Host phone = new Host();
        PaymentRecovery repair = new PaymentRecovery();
        List<Boolean> results = new ArrayList<>();
        repair.start(phone, results::add);
        phone.allowed = false;
        phone.later.remove().run();
        assertEquals("[bind]", phone.calls.toString());
        assertEquals("[false]", results.toString());
    }

    @Test public void staleTimeoutCannotBreakASecondRepair() {
        Host phone = new Host();
        PaymentRecovery repair = new PaymentRecovery();
        List<Boolean> results = new ArrayList<>();
        repair.start(phone, results::add);
        phone.connected = true;
        repair.onConnected();
        phone.connected = false;
        repair.start(phone, results::add);
        phone.later.remove().run();
        assertEquals("[bind, bind]", phone.calls.toString());
        assertEquals("[true]", results.toString());
        repair.cancel();
        while (!phone.later.isEmpty()) phone.later.remove().run();
        assertEquals("[true, false]", results.toString());
        assertEquals("[bind, bind]", phone.calls.toString());
    }

    @Test public void catchupRespectsOptInAgeAndOnlyProcessesKnownPaymentSources() {
        long now = 400_000_000L, since = now - 1500;
        assertTrue(PaymentRecovery.eligible("com.bankcomm.Bankcomm", now-100, now, since));
        assertFalse(PaymentRecovery.eligible("com.tencent.mm", since-1, now, since));
        assertFalse(PaymentRecovery.eligible("com.tencent.mm", now-86_400_001L, now, 0));
        assertFalse(PaymentRecovery.eligible("com.tencent.mm", now+1, now, 0));
        assertFalse(PaymentRecovery.eligible("cn.jianzhang.app.receiptqa", now, now, 0));
        assertFalse(PaymentRecovery.eligible("com.bankcomm.Bankcomm.fake", now, now, 0));
    }
}
