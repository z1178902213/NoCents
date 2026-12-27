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
        if (pkg == null) return null;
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
        "验证码|校验码|动态码|口令|密码|安全码|授权码|取件码|短信验证|身份验证|登录|风险|异常|失败|未成功|待付|待支付|未付款|未支付|请支付|"
        + "支付提醒.{0,6}请|立即支付|待扣|将于|将在|即将|预计|预约|预授权|撤销|取消|正在处理|退款中|申请退款|退款(?:申请|审核|受理|处理中)|待退款|"
        + "账单日|还款|可领|领取|优惠券|满减|可享|可得|可返|有礼|即可|领券|红包|累计|(?:本|上)(?:周|月|年)已?消费|"
        + "限时|抢购|好礼|抽奖|立即参加|成功后返|元起|另一笔|"
        + "收款(?!方|商户|单位)|转[账帐入出]|汇款|提现|充值|收入|收钱|代付|聊天|发来消息|"
        + "美元|港币|港元|欧元|日元|英镑|外币|[€$£]|USD|HKD|EUR|JPY|GBP|(?<![a-z])OTP(?![a-z])|verificationcode|passcode",
        Pattern.CASE_INSENSITIVE);
    private static final Pattern CHAT = Pattern.compile(
        "(?m)^[^:,。;\\n]{1,24}:\\s*(?:[你我他]?已(?:成功)?(?:支付|付款|向)|微信支付凭证|支付成功|付款成功|退款成功)");
    private static final Pattern ALERT = Pattern.compile("支付|付款|实付|扣款|消费|交易|订单|退款|退回|退还|账单");
    private static final String DEBIT = "(?:支付(?!宝)|付款|扣款|扣费|消费|支出|代扣)";
    private static final Pattern BANK_DEBIT = Pattern.compile(DEBIT);
    private static final Pattern DONE = Pattern.compile(
        DEBIT + "(?:成功|完成|了)|交易成功|(?:成功|已(?:完成)?|已(?:成功)?(?:向|在|用|通过|使用)[^,。;\\n]{1,36})" + DEBIT + "|实付");
    private static final Pattern REFUND = Pattern.compile(
        "退款(?:成功|完成|到账|入账|已完成|已退回)|已(?:成功|原路)?退(?:款|回|还)|已收到退款|退回成功|退款.{0,25}已(?:成功)?(?:到账|入账)");
    private static final Pattern EXCLUDED_AMOUNT = Pattern.compile(
        "(?:余额|额度|立减|优惠|节省|原价|返现|积分|手续费|原订单|原支付|原付款)(?:金额|为|共|剩余|可用|[:\\s])*$");
    private static final Pattern ORDER_TOTAL = Pattern.compile("订单(?:金额|总价|总额)[:\\s]*$");
    private static final String VALUE = "((?:[1-9]\\d{0,2}(?:,\\d{3})+|\\d{1,9})(?:\\.\\d{1,2})?)";
    private static final Pattern MONEY = Pattern.compile(
        "(?:人民币|CNY|RMB|¥)\\s*"+VALUE+"(?![\\d.]|,\\d|\\s*[万亿千])|(?<![\\d.,])"+VALUE+"\\s*元", Pattern.CASE_INSENSITIVE);
    private static final Pattern MERCHANT = Pattern.compile(
        "(?:商户(?:全称|名称)?|商家(?:名称)?|收款方|商品(?:说明|名称)?|交易对象|交易商户)\\s*[:为]\\s*([^,。;\\n|]{1,48})(?=[,。;\\n|]|$)"
        + "|(?:向|在|于)([^,。;\\n|]{2,36}?)(?:成功)?(?:消费|支付|付款|扣款)");
    private static final Pattern ISSUER = Pattern.compile(
        "(?:中国)?(?:交通|招商|工商|建设|农业|邮储|邮政储蓄|平安|兴业|浦发|光大|民生|中信|广发|华夏|上海|北京|宁波|厦门|福建海峡)银行|中国银行|福建农信(?:银行)?|交行|工行|农行|建行|招行|中行");
    private static final Pattern LAST = Pattern.compile(
        "(?:尾号(?:为)?|尾数|末四位|[储银信贷借]?[蓄行用记]?卡\\s*[(\\[]|\\*{2,}|银行\\s*\\()\\s*[:(]?\\s*(\\d{4})(?!\\d)");
    private static final Pattern CARD = Pattern.compile("信用卡|贷记卡|储蓄卡|借记卡");

    static PaymentParser parse(String pkg, String title, String body) {
        String source = source(pkg);
        if (source == null || title == null || body == null || title.length() > 120 || body.length() > 800) return null;
        String text = Normalizer.normalize(title + "\n" + body, Normalizer.Form.NFKC).replaceAll("\\p{Cf}", "");
        boolean refund = REFUND.matcher(text).find();
        String compact = text.replaceAll("\\s+", "");
        if (refund) compact = compact.replace("订单已取消", "");
        if (SKIP.matcher(compact).find() || CHAT.matcher(text).find()) return null;
        if (source.equals("微信支付") && !title.trim().matches("(?:\\[1条])?(?:微信支付|微信支付凭证|支付成功)(?:通知)?")) return null;
        boolean bank = source.contains("银行") || source.equals("福建农信");
        if (!bank && !title.trim().isEmpty() && !title.trim().startsWith(source) && !ALERT.matcher(title).find()) return null;
        if (!refund && (text.contains("退款") || text.contains("退回") || text.contains("退还"))) return null;
        boolean voucher = source.equals("微信支付") && text.contains("微信支付凭证");
        if (!bank && !refund && !voucher && !DONE.matcher(text).find()) return null;
        Matcher money = MONEY.matcher(text);
        int header = text.indexOf('\n');
        String amount = null;
        while (money.find()) {
            int start = Math.max(0, money.start() - 48);
            String before = text.substring(start, money.start());
            if (EXCLUDED_AMOUNT.matcher(before).find()) continue;
            if ((refund || text.contains("实付")) && ORDER_TOTAL.matcher(before).find()) continue;
            if (bank && !refund && !DONE.matcher(before).find()) {
                // A generic "消费提醒" heading cannot turn the following balance into a debit.
                int context = money.start() > header ? Math.max(start, header + 1) : start;
                if (!BANK_DEBIT.matcher(text.substring(context, money.start())).find()) return null;
            }
            String value = money.group(1) == null ? money.group(2) : money.group(1);
            BigDecimal number = new BigDecimal(value.replace(",", ""));
            if (number.signum() <= 0) return null;
            String next = number.setScale(2).toPlainString();
            if (amount != null && !next.equals(amount)) return null;
            amount = next;
        }
        if (amount == null) return null;
        Matcher match = MERCHANT.matcher(text);
        String merchant = "";
        while (match.find()) {
            String candidate = (match.group(1) != null ? match.group(1) : match.group(2))
                .split("(?:\\s+(?:订单|时间|付款|支付|交易|尾号|卡号|余额|金额|实付)|\\d+(?:\\.\\d+)?\\s*元|¥|人民币|https?://)", 2)[0].trim();
            if (candidate.length() >= 2 && candidate.length() <= 36
                && !candidate.matches("(?s).*?(?:\\d{4}|\\d+[月日:]|尾号|卡号|余额|[*/@:]|支付成功|储蓄卡|信用卡|\\d[ -]+\\d).*")) {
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
