import { describe, expect, it } from 'vitest';
import { averageAmount, compareAmounts, formatMoney, isPositiveAmount, subtractAmounts, sumAmounts } from '../utils/money';

describe('金额格式与精确计算', () => {
  it('格式化千分位和正负号', () => {
    expect(formatMoney('12800', 'CNY')).toBe('¥12,800.00');
    expect(formatMoney('4680.5', 'CNY')).toBe('¥4,680.50');
    expect(formatMoney('20', 'CNY', { sign: true })).toBe('+¥20.00');
  });

  it('保留输入中的小数点，计算时按整数处理，拒绝只有标点的金额', () => {
    expect(formatMoney('120.')).toBe('¥120.00');
    expect(compareAmounts('120.', '120.00')).toBe(0);
    expect(sumAmounts(['1.', '.02', '-0.'])).toBe('1.02');
    for (const invalid of ['.', '+.', '-.', '+', '-', '3..4']) {
      expect(isPositiveAmount(invalid)).toBe(false);
      expect(() => compareAmounts(invalid, '0')).toThrow();
    }
  });

  it('十进制相加不经过浮点计算', () => {
    expect(sumAmounts(['0.1', '0.2', '500.00'])).toBe('500.3');
    expect(sumAmounts(['12800.00', '0.005'])).toBe('12800.005');
    expect(subtractAmounts('10.00', '0.01')).toBe('9.99');
  });

  it('日均先除再按分四舍五入，大额与半分不丢精度', () => {
    expect(averageAmount('2.01', 2)).toBe('1.01');
    expect(averageAmount('2.009', 2)).toBe('1');
    expect(averageAmount('9007199254740993.01', 2)).toBe('4503599627370496.51');
    expect(() => averageAmount('3', 0)).toThrow(RangeError);
  });

  it('金额为空或零时不可作为有效正金额', () => {
    expect(isPositiveAmount('')).toBe(false);
    expect(isPositiveAmount('0.00')).toBe(false);
    expect(isPositiveAmount('0.01')).toBe(true);
    expect(compareAmounts('2.10', '2.1')).toBe(0);
  });
});
