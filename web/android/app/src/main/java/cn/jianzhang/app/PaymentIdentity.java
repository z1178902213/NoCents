package cn.jianzhang.app;

import java.nio.charset.StandardCharsets;
import java.util.UUID;

/** Short-lived fingerprints. Never persist a notification key, including after the user saves. */
final class PaymentIdentity {
    final String update, purchase, minute;

    PaymentIdentity(String update, String purchase, String minute) {
        this.update = update;
        this.purchase = purchase;
        this.minute = minute;
    }

    PaymentIdentity(String key, PaymentParser draft) {
        String amounts = draft.type + "|" + draft.amount;
        update = digest(key + "|" + amounts);
        purchase = draft.merchant.isEmpty() ? "" : digest(draft.merchant + "|" + amounts);
        minute = draft.transactionTime == null ? "" : digest(draft.transactionTime);
    }

    boolean matches(PaymentIdentity previous, long delta) {
        if (!minute.isEmpty() && !previous.minute.isEmpty() && !minute.equals(previous.minute)) return false;
        boolean named = !purchase.isEmpty() && !previous.purchase.isEmpty();
        if (named && !purchase.equals(previous.purchase)) return false;
        if (update.equals(previous.update)) return Math.abs(delta) < 90_000L;
        // Wallet and bank often publish the same purchase. Amount alone is insufficient.
        return named && Math.abs(delta) < 12_000L;
    }

    private static String digest(String value) {
        return UUID.nameUUIDFromBytes(value.getBytes(StandardCharsets.UTF_8)).toString();
    }
}
