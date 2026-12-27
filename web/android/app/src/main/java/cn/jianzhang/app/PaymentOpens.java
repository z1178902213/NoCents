package cn.jianzhang.app;

/** One pending launch per process. Activity recreation must not lose or replay a tap. */
final class PaymentOpens {
    static final class Request {
        final String id, aiToken;
        Request(String id, String aiToken) { this.id = id; this.aiToken = aiToken; }
    }
    private Request pending;

    static String uri(String id, boolean ai) {
        return "zz-payment://draft/" + id + (ai ? "/ai" : "/local");
    }

    synchronized boolean capture(String uri, String id, boolean ai, String token) {
        if (id == null || !id.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}") || !uri(id, ai).equals(uri)) return false;
        pending = new Request(id, ai ? token : null);
        return true;
    }

    synchronized Request take() {
        Request next = pending;
        pending = null;
        return next;
    }
}
