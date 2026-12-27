package cn.jianzhang.app;

import static org.junit.Assert.*;
import org.junit.Test;

public class PaymentProbeTest {
    @Test public void neverFallsBackToLocalWhenPermissionOrConnectionIsMissing() {
        assertNotNull(PaymentProbe.blocked(false, true, true, true));
        assertNotNull(PaymentProbe.blocked(true, false, true, true));
        assertNotNull(PaymentProbe.blocked(true, true, false, true));
        assertNotNull(PaymentProbe.blocked(true, true, true, false));
        assertNull(PaymentProbe.blocked(true, true, true, true));
    }

    @Test public void onlyCurrentAppAndCurrentProbeCanConfirmOnce() {
        for (String owner : new String[]{"cn.jianzhang.app", "cn.jianzhang.app.receiptqa"}) {
            PaymentProbe test = new PaymentProbe(owner);
            assertFalse(test.claim("com.android.shell", test.tag, 2));
            assertFalse(test.claim(owner, new PaymentProbe(owner).tag, 2));
            assertFalse(test.claim(owner, test.tag, 1));
            assertTrue(test.claim(owner, test.tag, 2));
            assertFalse(test.claim(owner, test.tag, 2));
        }
    }

    @Test public void rebindRequiresExplicitOptInAndAccess() {
        assertFalse(PaymentProbe.canRebind(23, true, true, false));
        assertFalse(PaymentProbe.canRebind(35, false, true, false));
        assertFalse(PaymentProbe.canRebind(35, true, false, false));
        assertFalse(PaymentProbe.canRebind(35, true, true, true));
        assertTrue(PaymentProbe.canRebind(24, true, true, false));
    }

    @Test public void coldAndWarmOpensAreOneShotAndAiNeedsTheMatchingAction() {
        PaymentOpens requests = new PaymentOpens();
        String id = "315282ae-6aae-4378-bad5-2a25cd118831";
        String uri = "zz-payment://draft/" + id;
        assertTrue(requests.capture(uri + "/local", id, false, null));
        assertFalse(requests.capture(null, null, false, null)); // BridgeActivity replay after clearing the Intent
        PaymentOpens.Request first = requests.take();
        assertEquals(id, first.id);
        assertNull(first.aiToken);
        assertNull(requests.take());
        assertFalse(requests.capture(uri + "/local", id, true, "bad"));
        assertFalse(requests.capture(uri + "/ai", "short", true, "bad"));
        assertTrue(requests.capture(uri + "/ai", id, true, "token"));
        assertEquals("token", requests.take().aiToken);
        assertNull(requests.take());
        assertTrue(requests.capture(uri + "/local", id, false, "untrusted"));
        assertNull(requests.take().aiToken);
    }
}
