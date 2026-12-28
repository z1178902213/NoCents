package cn.jianzhang.app;

import java.util.LinkedHashSet;
import java.util.Set;
import java.util.regex.Pattern;

/** Pure adapter for notification fields. Only the extracted draft or a fixed reason leaves here. */
final class PaymentEvent {
    private static final Pattern MESSAGE_START = Pattern.compile(
        "^(?:微信支付凭证|[你您]已(?:成功|向|在|使用|支付|付款|收到)|(?:交易|支付|付款|消费|退款)(?:成功|金额|到账)|实付|[¥￥])");
    private static final Pattern SERVICE_TITLE = Pattern.compile(
        "(?:银行卡|信用卡|借记卡|储蓄卡|账户|订单)?(?:动账|交易|消费|支付|扣款|付款|退款|订单|账务)(?:成功|通知|提醒|信息|变动|到账|凭证)");
    private static final Pattern SERVICE_START = Pattern.compile(
        "^(?:您(?:的)?(?:尾号|卡号|账户|信用卡|借记卡|储蓄卡|于|在)|尾号|卡号|末四位|(?:订单|本次)实付|订单已支付|订单支付成功)");
    final PaymentParser draft;
    final String reason;

    private PaymentEvent(PaymentParser draft, String reason) {
        this.draft = draft;
        this.reason = reason;
    }

    static PaymentEvent ignored() { return new PaymentEvent(null, "ignored"); }

    static PaymentEvent read(String pkg, CharSequence title, CharSequence bigTitle, CharSequence text,
                             CharSequence bigText, CharSequence subText, CharSequence summary,
                             CharSequence[] lines, boolean messageCategory) {
        if (PaymentParser.source(pkg) == null) return ignored();
        if ((title != null && title.length() > 120) || (bigTitle != null && bigTitle.length() > 120)
            || (lines != null && lines.length > 12)) return new PaymentEvent(null, "invalid");
        String heading = title == null ? "" : title.toString().trim();
        if (heading.isEmpty() && bigTitle != null) heading = bigTitle.toString().trim();
        // A simple notification can use CATEGORY_MESSAGE without carrying a conversation.
        // Allow only fixed payment-service headings and an explicit receipt-like opening.
        if (messageCategory) {
            boolean official = ("com.tencent.mm".equals(pkg) && heading.matches("微信支付(?:凭证|通知)?"))
                || ("com.eg.android.AlipayGphone".equals(pkg) && heading.matches("支付宝|支付成功|付款成功|退款成功|退款到账"));
            CharSequence lead = text != null && text.length() > 0 ? text : bigText;
            if (lead == null || lead.length() > 800) return ignored();
            String opening = lead.toString().trim();
            boolean service = !"com.tencent.mm".equals(pkg) && !"com.eg.android.AlipayGphone".equals(pkg)
                && (SERVICE_TITLE.matcher(heading).matches() || heading.equals(PaymentParser.source(pkg)));
            if (!(official || service) || !(MESSAGE_START.matcher(opening).find()
                || (service && SERVICE_START.matcher(opening).find()))) return ignored();
        }

        // Do not parse only the first plausible field. An expanded view can carry a
        // different amount, and the compact view can carry a sensitive warning.
        Set<String> fields = new LinkedHashSet<>();
        for (CharSequence value : new CharSequence[]{bigTitle, bigText, text, subText, summary}) {
            if (!append(fields, value)) return new PaymentEvent(null, "invalid");
        }
        if (lines != null) for (CharSequence line : lines) {
            if (!append(fields, line)) return new PaymentEvent(null, "invalid");
        }
        fields.remove(heading);
        StringBuilder body = new StringBuilder();
        for (String field : fields) {
            if (body.length() != 0) body.append('\n');
            body.append(field);
            if (body.length() > 800) return new PaymentEvent(null, "invalid");
        }
        PaymentParser draft = PaymentParser.parse(pkg, heading, body.toString());
        if (draft == null && body.length() == 0) return new PaymentEvent(null, "empty");
        return new PaymentEvent(draft, draft == null ? "ignored" : null);
    }

    private static boolean append(Set<String> fields, CharSequence value) {
        if (value == null) return true;
        if (value.length() > 800) return false;
        String field = value.toString().trim();
        if (!field.isEmpty()) fields.add(field);
        return true;
    }
}
