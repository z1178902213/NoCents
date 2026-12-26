package cn.jianzhang.app;

import java.math.BigDecimal;
import java.text.Normalizer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Pure, conservative extraction. Never pass a whole notification to the WebView. */
final class PaymentParser {
    final String source, amount, merchant, account, type, transactionTime, transactionDay;
    private PaymentParser(String source, String amount, String merchant, String account, boolean refund, String text) {
        // A timestamp must be tied to this payment, never a promotion or the original order of a refund.
        Matcher clock = (refund ? REFUND_TIME : PAYMENT_TIME).matcher(text);
        String minute = null, day = null;
        if (clock.find()) {
            minute = clock.group(4) + ":" + clock.group(5);
            if (minute.length() == 4) minute = "0" + minute;
            if (clock.group(1) != null) day = clock.group(1) + "-" + clock.group(2) + "-" + clock.group(3);
            if (clock.find()) { minute = null; day = null; }
        }
        transactionTime = minute;
        transactionDay = day;
        this.source = source;
        this.amount = amount;
        this.merchant = merchant;
        this.account = account;
        this.type = refund ? "refund" : "expense";
    }

    static String source(String pkg) {
        switch (pkg) {
            case "com.eg.android.AlipayGphone": return "支付宝";
            case "com.tencent.mm": return "微信支付";
            case "com.unionpay": return "云闪付";
            case "com.sankuai.meituan": case "com.sankuai.meituan.takeoutnew": return "美团";
            case "com.dianping.v1": return "大众点评";
            case "com.jingdong.app.mall": case "com.jd.jrapp": return "京东";
            case "com.taobao.taobao": return "淘宝";
            case "com.tmall.wireless": return "天猫";
            case "com.taobao.idlefish": return "闲鱼";
            case "com.xunmeng.pinduoduo": return "拼多多";
            case "com.bankcomm.Bankcomm": case "com.bankcomm.maidanba": return "交通银行";
            case "com.yitong.fjnx.mbank.android": return "福建农信";
            case "com.chinamworld.main": return "建设银行";
            case "com.icbc": return "工商银行";
            case "com.android.bankabc": return "农业银行";
            case "com.chinamworld.bocmbci": return "中国银行";
            case "cmb.pb": return "招商银行";
            case "com.cmbchina.ccd.pluto.cmbActivity": return "招商银行信用卡";
            case "com.yitong.mbank.psbc": return "邮储银行";
            case "com.pingan.paces.ccms": return "平安银行";
            case "cn.com.spdb.mobilebank.per": return "浦发银行";
            case "com.cib.cibmb": return "兴业银行";
            case "com.ecitic.bank.mobile": return "中信银行";
            default: return null;
        }
    }

    private static final String CLOCK = "时间\\s*:?\\s*(?:(20\\d{2})[-/年](\\d\\d)[-/月](\\d\\d)日?[ T]*)?"
        + "([01]?\\d|2[0-3]):([0-5]\\d)(?::[0-5]\\d)?(?![:\\d])";
    private static final Pattern PAYMENT_TIME = Pattern.compile("(?:交易|支付|付款|消费|扣款)" + CLOCK);
    private static final Pattern REFUND_TIME = Pattern.compile("(?:退款|到账|退回)" + CLOCK);
    private static final Pattern SKIP = Pattern.compile(
        "验证码|校验码|动态码|口令|密码|安全码|授权码|取件码|登录|风险|异常|失败|未成功|待付|待支付|未付款|尚未支付|请支付|"
        + "支付提醒.{0,6}请|待扣|将于|即将|预约|预授权|撤销|已取消|退款中|申请退款|退款申请|退款审核|待退款|"
        + "账单日|还款|可领|优惠券|满减|已收款|收款成功|收款到账|转账|红包|美元|港币|欧元|日元|USD|HKD|EUR|JPY|\\bOTP\\b",
        Pattern.CASE_INSENSITIVE);
    private static final Pattern PAYMENT = Pattern.compile(
        "(?:支付|付款|实付|扣款|扣费|消费|支出|代扣|交易成功|已付|退款|退回|退还|原路退)");
    private static final Pattern DONE = Pattern.compile(
        "支付成功|付款成功|消费成功|交易成功|扣款成功|扣费成功|已(?:成功)?(?:支付|付款|扣款|扣费|消费|支出)|实付");
    private static final Pattern REFUND = Pattern.compile(
        "退款(?:成功|到账|已到账|已退回)|已(?:成功)?退(?:款|回|还)|原路退回|退回成功|退款.{0,25}已到账");
    private static final String VALUE = "((?:[1-9]\\d{0,2}(?:,\\d{3})+|\\d{1,9})(?:\\.\\d{1,2})?)";
    private static final Pattern MONEY = Pattern.compile(
        "(?:人民币|CNY|RMB|¥)\\s*"+VALUE+"(?![\\d.]|,\\d)|(?<![\\d.])"+VALUE+"\\s*元", Pattern.CASE_INSENSITIVE);
    private static final Pattern MERCHANT = Pattern.compile(
        "(?:商户(?:全称|名称)?|商家(?:名称)?|收款方|商品(?:说明|名称)?|交易对象|交易商户)\\s*[:为]\\s*([^,。;\\n|]{1,48})"
        + "|(?:向|在|于)([^,。;\\n|]{2,36}?)(?:成功)?(?:消费|支付|付款|扣款)");
    private static final Pattern ISSUER = Pattern.compile(
        "(?:中国)?(?:交通|招商|工商|建设|农业|邮储|邮政储蓄|平安|兴业|浦发|光大|民生|中信|广发|华夏|上海|北京|宁波|厦门|福建海峡)银行|中国银行|福建农信(?:银行)?|交行|工行|农行|建行|招行|中行");
    private static final Pattern LAST = Pattern.compile(
        "(?:尾号(?:为)?|尾数|末四位|[储银信贷借]?[蓄行用记]?卡\\s*[(\\[]|\\*{2,}|银行\\s*\\()\\s*[:(]?\\s*(\\d{4})(?!\\d)");
    private static final Pattern CARD = Pattern.compile("信用卡|贷记卡|储蓄卡|借记卡");

    static PaymentParser parse(String pkg, String title, String body) {
        String source = source(pkg);
        if (source == null || title == null || body == null || title.length() > 120 || body.length() > 800) return null;
        String text = Normalizer.normalize(title + "\n" + body, Normalizer.Form.NFKC);
        if (SKIP.matcher(text).find()) return null;
        if (source.equals("微信支付") && !title.trim().matches("(?:\\[\\d+条])?(?:微信支付|微信收款助手|微信支付凭证|支付成功)(?:通知)?")) return null;
        boolean refund = REFUND.matcher(text).find();
        boolean bank = source.contains("银行") || source.equals("福建农信");
        if (!refund && (text.contains("退款") || text.contains("退回") || text.contains("退还"))) return null;
        boolean voucher = source.equals("微信支付") && text.contains("微信支付凭证");
        if (!bank && !refund && !voucher && !DONE.matcher(text).find()
            && !text.matches("(?s).*(?:微信支付|支付宝|云闪付).*?(?:付款|支付|扣款|消费)\\s*[:¥]?\\s*\\d+[.\\d]*元.*")) return null;
        Matcher money = MONEY.matcher(text);
        String amount = null;
        int score = -1;
        while (money.find()) {
            String before = text.substring(Math.max(0, money.start() - 48), money.start());
            String near = before.substring(Math.max(0,before.length()-14));
            if (near.matches("(?s).*(?:余额|额度|立减|优惠|节省|原价|返现|积分|累计|手续费)(?:为|共|剩余|可用|[:\\s])*?$")) continue;
            if (!PAYMENT.matcher(before).find()) continue;
            if (bank && !refund && !before.matches("(?s).*(?:支付|消费|支出|扣款|扣费|付款|代扣|交易成功).*")) continue;
            int rank = near.matches("(?s).*(?:实付|退款|退回|退还)(?:成功|金额|已到账)?[:\\s]*$") ? 3
                : PAYMENT.matcher(near).find() ? 2 : 1;
            String value = money.group(1) == null ? money.group(2) : money.group(1);
            BigDecimal number = new BigDecimal(value.replace(",", ""));
            if (number.signum() <= 0) continue;
            if (rank > score) { score = rank; amount = number.setScale(2).toPlainString(); }
            else if (rank == score && !number.setScale(2).toPlainString().equals(amount)) amount = null;
        }
        if (amount == null) return null;
        Matcher match = MERCHANT.matcher(text);
        String merchant = "";
        while (match.find()) {
            String candidate = (match.group(1) != null ? match.group(1) : match.group(2))
                .split("(?:\\s+(?:订单|时间|付款|支付|交易|尾号|余额|金额|实付)|¥|人民币|https?://)")[0].trim();
            if (candidate.length() >= 2 && candidate.length() <= 36
                && !candidate.matches("(?s).*?(?:\\d{5}|\\d+[月日:]|尾号|余额|[*/@]|支付成功|储蓄卡|信用卡|\\d[ -]+\\d).*")) {
                merchant = candidate;
                break;
            }
        }
        Matcher issuer = ISSUER.matcher(text), last = LAST.matcher(text), card = CARD.matcher(text);
        String account = bank ? source : issuer.find() ? issuer.group() : "";
        if (card.find() && !account.endsWith("信用卡")) account += card.group();
        if (last.find()) account += account.isEmpty() ? "尾号" + last.group(1) : "（" + last.group(1) + "）";
        if (account.isEmpty()) {
            if (text.contains("零钱通")) account = "零钱通";
            else if (text.contains("余额宝")) account = "余额宝";
            else if (text.contains("微信钱包") || text.contains("使用零钱")) account = "微信零钱";
            else if (text.contains("支付宝余额")) account = "支付宝余额";
            else if (text.contains("花呗")) account = "花呗";
        }
        return new PaymentParser(source, amount, merchant, account, refund, text);
    }
}
