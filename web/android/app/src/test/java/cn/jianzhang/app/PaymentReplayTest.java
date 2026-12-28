package cn.jianzhang.app;

import static org.junit.Assert.*;
import org.junit.Test;

/** Offline, invented fixtures only. No Android device, network or user data. */
public class PaymentReplayTest {
    private static final String ALI = "com.eg.android.AlipayGphone";
    private static final String TAO = "com.taobao.taobao";
    private static final String MEITUAN = "com.sankuai.meituan.takeoutnew";
    private static final String CCB = "com.chinamworld.main";

    private static void expect(String pkg, String title, String text, String type, String amount, String merchant) {
        PaymentParser draft = PaymentParser.parse(pkg, title, text);
        assertNotNull(title + " / " + text, draft);
        assertEquals(type, draft.type);
        assertEquals(amount, draft.amount);
        assertEquals(merchant, draft.merchant);
    }

    @Test public void walletCanUseOnlyACurrencySymbol() {
        expect(ALI, "支付宝", "你已向示例便利店付款￥12.80，付款方式：余额宝", "expense", "12.80", "示例便利店");
        expect("com.unionpay", "银联消费提醒", "您成功支付人民币 8.00 元，商户：示例超市", "expense", "8.00", "示例超市");
    }

    @Test public void completedOrdersAndRefunds() {
        expect(TAO, "订单支付成功", "订单金额：100元，实付金额：￥88.00，商家：示例书店", "expense", "88.00", "示例书店");
        expect(MEITUAN, "美团外卖", "您的订单已完成支付，支付金额：¥21.50，商家名称：示例餐厅", "expense", "21.50", "示例餐厅");
        expect(TAO, "退款已完成", "原订单金额：100元，实际退款：￥18.20", "refund", "18.20", "");
        expect("com.sankuai.meituan", "退款提醒", "您的退款 6.50 元已成功到账", "refund", "6.50", "");
        expect(ALI, "支付宝", "已收到退款 15.30 元，原路退回余额宝", "refund", "15.30", "");
        expect(MEITUAN, "退款成功", "您的订单已取消，退款8.20元已原路退回", "refund", "8.20", "");
        expect(ALI, "支付宝", "您已成功向示例超市付款￥21.50", "expense", "21.50", "示例超市");
    }

    @Test public void explicitBankDebitsAndCredits() {
        expect(CCB, "账户变动通知", "您尾号1234的储蓄卡快捷支付支出人民币1,025.80元，活期余额5000元", "expense", "1025.80", "");
        expect("cmb.pb", "交易提醒", "您尾号1234的信用卡消费退款入账人民币12.00元，可用额度5000元", "refund", "12.00", "");
        expect("com.icbc", "工银信使", "尾号1234借记卡消费支出人民币25.10元，账户可用余额为1,025.00元", "expense", "25.10", "");
    }

    @Test public void rejectsTransfersCouponsAndIncompleteRefunds() {
        for (String text : new String[]{
            "您已支付20元，资金已转出", "向好友转帐支付成功20元", "您已支付20元，立即领取好礼",
            "预计明天原路退回20元", "退款20元将在3个工作日内原路退回", "退款受理成功，原路退回12元",
            "支付成功可享20元优惠", "实付满20元即可参与", "开通后支付成功可得30元",
            "已支付10元，实付20元", "支付成功12元，另一笔交易金额30元", "支付成功1,00元",
            "支付成功20元，短信验证 123456", "您的动态口令为 123456，实付 20元",
            "订单支付成功，余额20元", "支付成功，累计消费500元", "已支付20元，银行卡转入50元"
        }) assertNull(text, PaymentParser.parse(ALI, "支付宝", text));
        assertNull(PaymentParser.parse(CCB, "消费提醒", "本月消费累计已达500元"));
        assertNull(PaymentParser.parse(CCB, "消费有礼", "刷卡消费20元可得积分"));
        assertNull(PaymentParser.parse(CCB, "交易成功", "收入人民币100元"));
    }

    @Test public void rejectsChatsAndSpoofedSources() {
        for (String app : new String[]{ALI, TAO, "com.tencent.mm", "com.taobao.idlefish"})
            assertNull(app, PaymentParser.parse(app, "朋友", "支付成功20元"));
        for (String app : new String[]{"cn.jianzhang.app", "cn.jianzhang.app.receiptqa", TAO + ".clone", "com.android.mms"})
            assertNull(app, PaymentParser.parse(app, "支付成功", "支付成功20元"));
    }

    @Test public void merchantNeverSwallowsTrailingPaymentData() {
        expect(ALI, "支付成功", "实付20元，商户名称：示例餐厅 订单号：1234", "expense", "20.00", "示例餐厅");
        expect(ALI, "支付成功", "实付20元，商户名称：示例餐厅 卡号：1234", "expense", "20.00", "示例餐厅");
        expect(TAO, "支付成功", "商家名称：示例超市 实付金额：15.00元", "expense", "15.00", "示例超市");
        expect(ALI, "支付成功", "商家：示例超市 18.20元", "expense", "18.20", "示例超市");
    }

    @Test public void disallowsRedactedAndDisguisedSensitiveNotices() {
        for (String text : new String[]{"支付成功20元，OTP123456", "支付成功20元，verification code 123456", "支付成功20元，验证码已隐藏",
            "支付成功20元，另一笔退款成功20元", "支付成功20元，退款已取消", "支付成功20元，限时抢购", "支付成功20元，领好礼",
            "您已向示例超市付款20元，快去抽奖", "支付成功后返20元", "支付成功1元起", "支付成功 20元，立即参加"})
            assertNull(text, PaymentParser.parse(ALI, "支付宝", text));
        assertNull(PaymentParser.parse("com.tencent.mm", "[2条]微信支付", "微信支付凭证 20元"));
        assertNull(PaymentParser.parse("com.tencent.mm", "微信支付", "小张：支付成功20元"));
        assertNull(PaymentParser.parse(ALI, "支付宝", "小张：支付成功20元"));
    }

    @Test public void currencyAndAmountMustBeUnambiguous() {
        for (String text : new String[]{"已支付￥10.00或12.00元", "已支付￥10.00，￥20.00", "支付成功20元，银行卡余额为30.00元，另一笔金额12元",
            "支付成功 0.00元，余额50元", "支付成功 10.20万元", "支付成功人民币10.20万元", "支付成功￥1,00.00元",
            "支付成功1234567890元", "已支付20元，验 证 码1234", "支付成功 12 元，动态验证码1234", "支付成功 20元，交易正在处理",
            "支付成功 123港元", "支付成功 €12.00元", "支付成功 100日元", "支付成功 12.99元，交易取消", "支付成功 12.99元，代付信息"})
            assertNull(text, PaymentParser.parse(ALI, "支付宝", text));
    }

    @Test public void noPaymentIsInferredFromAQuoteOrNotificationTitleAlone() {
        for (String text : new String[]{"实付金额为20元，点击立即支付", "支付成功后可返现30元", "本周消费20元", "帮您省下20元",
            "您本月已消费20元", "可用额度20元", "卡号尾号1234，可用余额20元", "收到一笔20元", "到账20元"})
            assertNull(text, PaymentParser.parse(CCB, "消费提醒", text));
    }

    @Test public void mergesAndroidCompactExpandedAndInboxFields() {
        PaymentEvent event = PaymentEvent.read(TAO, "淘宝", "支付成功", "实付￥19.50", "商户名称：示例文具店",
            null, null, new String[]{"实付￥19.50", "支付方式：交通银行储蓄卡(1234)"}, false);
        assertNotNull(event.draft);
        assertEquals("19.50", event.draft.amount);
        assertEquals("示例文具店", event.draft.merchant);
        assertEquals("交通银行储蓄卡（1234）", event.draft.account);

        event = PaymentEvent.read(MEITUAN, null, "退款到账", null, null, null, null,
            new String[]{"退款金额：", "￥16.40", "退款时间：08:15"}, false);
        assertNotNull(event.draft);
        assertEquals("16.40", event.draft.amount);
        assertEquals("refund", event.draft.type);
        assertEquals("08:15", event.draft.transactionTime);

        event = PaymentEvent.read(ALI, "支付宝", null, "你已向示例食堂付款9元",
            "点击查看详情", null, null, null, false);
        assertNotNull(event.draft);
        assertEquals("示例食堂", event.draft.merchant);
    }

    @Test public void unsafeAuxiliaryFieldsCanVetoAnOtherwiseValidNotice() {
        assertNull(PaymentEvent.read(ALI, "支付宝", null, "验证码123456", "支付成功15元", null, null, null, false).draft);
        assertNull(PaymentEvent.read(ALI, "支付宝", null, "支付成功15元", null, "动态码", null, null, false).draft);
        assertNull(PaymentEvent.read(ALI, "支付宝", null, "支付成功15元", null, null, "待支付", null, false).draft);
        assertNull(PaymentEvent.read(ALI, "支付宝", null, "支付成功15元", null, null, null, new String[]{"转账"}, false).draft);
        assertNull(PaymentEvent.read(ALI, "支付宝", null, "支付成功15元", "支付成功25元", null, null, null, false).draft);
        assertNull(PaymentEvent.read(ALI, "朋友", null, "支付成功15元", null, null, null, null, true).draft);
        assertEquals("empty", PaymentEvent.read(ALI, "支付宝", null, null, null, null, null, null, false).reason);
        assertEquals("invalid", PaymentEvent.read(ALI, "支付宝", null, "支付成功15元", "a".repeat(801), null, null, null, false).reason);
    }

    @Test public void serviceMessagesFromBanksAndOrdersAreNotAllChats() {
        String bank = "com.bankcomm.Bankcomm";
        String text = "您尾号1234的储蓄卡已消费人民币18.50元，可用余额100.00元";
        assertNotNull(PaymentEvent.read(bank, "交易提醒", null, text, null, null, null, null, true).draft);
        for (String pkg : new String[]{"com.taobao.taobao","com.sankuai.meituan","com.jingdong.app.mall","com.unionpay"}) {
            assertNotNull(PaymentEvent.read(pkg, "支付成功", null, "订单实付￥18.50", null, null, null, null, true).draft);
            assertNull(PaymentEvent.read(pkg, "商家客服", null, "订单实付￥18.50", null, null, null, null, true).draft);
        }
        assertNull(PaymentEvent.read(bank, "交易提醒", null, text, null, "动态码", null, null, true).draft);
        assertNull(PaymentEvent.read(bank, "理财顾问", null, text, null, null, null, null, true).draft);
        assertNull(PaymentEvent.read(bank, "交易提醒", null, "小明：支付成功88元", null, null, null, null, true).draft);
    }

    @Test public void messageCategoryNeedsAnExactOfficialTitleAndTransaction() {
        assertNotNull(PaymentEvent.read("com.tencent.mm", "微信支付", null, "微信支付凭证 ￥12.00", null, null, null, null, true).draft);
        assertNotNull(PaymentEvent.read(ALI, "支付宝", null, "你已向示例超市付款￥9.99", null, null, null, null, true).draft);
        assertNotNull(PaymentEvent.read(ALI, "支付成功", null, "付款金额：18.50元", null, null, null, null, true).draft);
        for (String title : new String[]{"微信支付好友", "好友", "支付宝客服", "支付成功小组", "朋友的订单", "[2条]微信支付"}) {
            assertNull(PaymentEvent.read("com.tencent.mm", title, null, "微信支付凭证 ￥12.00", null, null, null, null, true).draft);
            assertNull(PaymentEvent.read(ALI, title, null, "你已向示例超市付款￥9.99", null, null, null, null, true).draft);
        }
        assertNull(PaymentEvent.read(ALI, "支付宝", null, "小明：支付成功15元", null, null, null, null, true).draft);
        assertNull(PaymentEvent.read(ALI, "支付宝", null, "支付成功15元", null, null, "验证码", null, true).draft);
    }

    @Test public void palmLifeUsesTheDeclaredPackageAndRejectsLookalikes() {
        String pkg = "com.cmbchina.ccd.pluto.cmbActivity";
        String text = "您尾号1234的信用卡12月25日08:30消费人民币58.80元，商户名称：示例超市，可用额度1000.00元";
        PaymentParser row = PaymentParser.parse(pkg, "信用卡交易提醒", text);
        assertNotNull(row);
        assertEquals("58.80", row.amount);
        assertEquals("招商银行信用卡（1234）", row.account);
        assertEquals("示例超市", row.merchant);
        assertNull(PaymentParser.parse(pkg.toLowerCase(java.util.Locale.ROOT), "信用卡交易提醒", text));
    }

    @Test public void suppressesUpdatesWithoutMergingUnrelatedPurchases() {
        PaymentParser base = PaymentParser.parse(ALI, "支付成功", "实付15元，交易时间 10:10");
        PaymentParser withMerchant = PaymentParser.parse(ALI, "支付成功", "实付15元，商户：示例超市，交易时间 10:10");
        PaymentParser next = PaymentParser.parse(ALI, "支付成功", "实付15元，商户：示例超市，交易时间 10:11");
        PaymentParser bank = PaymentParser.parse(CCB, "消费通知", "消费15元，商户：示例超市");
        PaymentParser refund = PaymentParser.parse(TAO, "退款到账", "退款15元，商户：示例超市");
        PaymentIdentity first = new PaymentIdentity("event-a", base);
        PaymentIdentity second = new PaymentIdentity("event-a", withMerchant);
        assertTrue(second.matches(first, 5_000));
        assertTrue(new PaymentIdentity("bank-event", bank).matches(second, 5_000));
        assertFalse(new PaymentIdentity("event-a", next).matches(second, 5_000));
        assertFalse(new PaymentIdentity("event-a", refund).matches(second, 5_000));
        assertFalse(new PaymentIdentity("event-b", base).matches(first, 5_000));
        assertFalse(new PaymentIdentity("event-a", base).matches(first, 100_000));
        assertFalse(new PaymentIdentity("bank-event", bank).matches(second, 60_000));
    }
}
