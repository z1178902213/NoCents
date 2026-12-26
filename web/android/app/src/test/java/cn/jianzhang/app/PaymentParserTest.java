package cn.jianzhang.app;

import static org.junit.Assert.*;
import org.junit.Test;

public class PaymentParserTest {
    private static final String WX = "com.tencent.mm", ALI = "com.eg.android.AlipayGphone";
    @Test public void readsOnlyUnambiguousTransactionClocks() {
        PaymentParser row = PaymentParser.parse(ALI,"支付成功","实付18元，交易时间：2026年12月25日 8:23:15");
        assertEquals("08:23", row.transactionTime);
        assertEquals("2026-12-25", row.transactionDay);
        assertEquals("00:00", PaymentParser.parse(ALI,"支付成功","实付18元，付款时间 00:00").transactionTime);
        for (String text : new String[]{"活动截止时间 12:30","付款时间 24:01","支付时间 23:14:89","交易时间 14:30 支付时间 14:32"})
            assertNull(PaymentParser.parse(ALI,"支付成功","实付18元，"+text).transactionTime);
        assertNull(PaymentParser.parse(ALI,"退款成功","退款成功18元，原支付时间 22:12").transactionTime);
    }

    @Test public void extractsBankWithoutBalance() {
        PaymentParser item = PaymentParser.parse("com.bankcomm.Bankcomm","交易提醒",
            "尾号1234储蓄卡在示例咖啡店消费人民币18.50元，余额100.00元");
        assertEquals("18.50",item.amount);
        assertEquals("交通银行储蓄卡（1234）",item.account);
        assertEquals("示例咖啡店",item.merchant);
        assertEquals("expense",item.type);
    }
    @Test public void supportsWalletAndBankFormats() {
        PaymentParser item = PaymentParser.parse(WX,"微信支付","微信支付凭证\n支付成功 ￥13.5\n商户名称：示例超市\n支付方式：交行储蓄卡(4321)");
        assertEquals("13.50",item.amount);
        assertEquals("示例超市",item.merchant);
        assertEquals("交行储蓄卡（4321）",item.account);
        assertEquals("1088.00",PaymentParser.parse("com.yitong.fjnx.mbank.android","交易通知",
            "您的信用卡尾号为1234消费人民币1,088.00元,可用额度3000元").amount);
        assertEquals("34.00",PaymentParser.parse(ALI,"支付宝","你已向便利店付款34元").amount);
        assertEquals("34.00",PaymentParser.parse(ALI,"支付宝","已使用支付宝余额支付成功34元，余额270元").amount);
        assertEquals("6.30",PaymentParser.parse(WX,"微信支付","微信支付凭证 ¥6.30").amount);
        assertEquals("refund",PaymentParser.parse("com.taobao.taobao","退款成功","退款金额：¥12.80").type);
        for (String pkg : new String[]{"com.unionpay","com.sankuai.meituan","com.jingdong.app.mall","com.taobao.taobao"}) {
            assertEquals("7.20",PaymentParser.parse(pkg,"支付成功","订单金额 10元，实付7.20元").amount);
        }
    }
    @Test public void ignoresAmbiguousAndPrivateMessages() {
        assertNull(PaymentParser.parse("cn.jianzhang.app.receiptqa","支付成功","支付20元"));
        assertNull(PaymentParser.parse(WX,"同事","微信支付成功20元"));
        for (String s:new String[]{"验证码123456,支付成功20元","未付款20元","支付失败20元","支付成功20元，请领优惠券",
            "即将支付20元","交易成功0元","订单待支付32元","退款申请已提交20元","支付成功20美元","支付成功12.345元",
            "已支付 1234567890123456元","已收款20元","已支付10元，已支付20元","请支付0.01元","已支付20元，已撤销"}) {
            assertNull(s,PaymentParser.parse(ALI,"支付宝",s));
        }
    }
}
