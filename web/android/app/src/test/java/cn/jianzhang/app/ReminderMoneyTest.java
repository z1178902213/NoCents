package cn.jianzhang.app;

import java.lang.reflect.Method;
import java.math.BigDecimal;
import org.junit.Test;
import static org.junit.Assert.assertEquals;

public class ReminderMoneyTest {
    private String money(String value, String sign) throws Exception {
        Method method = DailyReminderReceiver.class.getDeclaredMethod("signedMoney", BigDecimal.class, String.class, String.class);
        method.setAccessible(true);
        return (String) method.invoke(null, new BigDecimal(value), "CNY", sign);
    }
    @Test public void preservesSubCentAmounts() throws Exception {
        assertEquals("+¥0.001", money("0.001", "+"));
    }
    @Test public void preservesFractionBeyondTwoDigits() throws Exception {
        assertEquals("−¥12,800.005", money("12800.005", "−"));
    }
    @Test public void netRefundHasPositiveCashFlowSign() throws Exception {
        assertEquals("+¥1.234", money("-1.234", "−"));
    }
    @Test public void preservesLargeExactValueAndZero() throws Exception {
        assertEquals("−¥9,007,199,254,740,993.01", money("9007199254740993.01", "−"));
        assertEquals("−¥0.00", money("0", "−"));
    }
}
