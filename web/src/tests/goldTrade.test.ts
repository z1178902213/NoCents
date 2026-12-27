import { afterEach, describe, expect, it, vi } from 'vitest';
import { RealApi } from '../api/client';
import { goldChange, goldTradeAmount } from '../utils/goldTrade';

describe('黄金持仓变更', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('实际价只用于克数有变化的那笔，校验基于打开编辑器时的原始持仓', () => {
    expect(goldChange('5.', '990.', '10.0000')).toMatchObject({
      delta: '-5', validPrice: true, data: { grams: '5', expected_grams: '10.0000', trade_price: '990' },
    });
    expect(goldChange('10.0000', '900', '10').data).toEqual({ grams: '10.0000', expected_grams: '10' });
    expect(goldChange('0', '', '2.1').data).toEqual({ grams: '0', expected_grams: '2.1' });
    expect(goldChange('2.1', '820.55').data).toEqual({ grams: '2.1', trade_price: '820.55' });
    expect(goldChange('0', '').data).toEqual({ grams: '0' });
  });

  it('克数至多四位小数，实际价可留空，填写时需正数且至多两位小数', () => {
    for (const grams of ['', '0.00001', '100000000', '-2', '.']) expect(goldChange(grams, '').validGrams).toBe(false);
    expect(goldChange('99999999.9999', '').validGrams).toBe(true);
    for (const price of ['0', '0.00', '.', '-1', '1.001', '1e3', '100000000']) expect(goldChange('1', price).validPrice).toBe(false);
    for (const price of ['', '0.01', '99999999.99']) expect(goldChange('1', price).validPrice).toBe(true);
  });

  it('按绝对变动克数预览金额，只在分位四舍五入，未知单价不补零', () => {
    expect(goldTradeAmount('-5', '990')).toBe('4950.00');
    expect(goldTradeAmount('0.0001', '50')).toBe('0.01');
    expect(goldTradeAmount('0.0001', '49.99')).toBe('0.00');
    expect(goldTradeAmount('99999999.9999', '99999999.99')).toBe('9999999998990000.00');
    expect(goldTradeAmount('1', null)).toBeNull();
  });

  it('新账本无历史持仓时先辨别服务版本，不能将实际价静默交给旧服务', async () => {
    const api = new RealApi();
    api.configure('http://demo', '');
    for (const [version, supported] of [['1.5.99', false], ['1.6.0', true], ['1.10.0', true], ['unknown', false]] as const) {
      vi.stubGlobal('fetch', async () => Response.json({ status: 'ok', version }));
      expect(await api.supportsGoldTrades()).toBe(supported);
    }
  });
});
