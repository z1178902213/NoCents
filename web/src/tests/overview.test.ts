import { describe, expect, it } from 'vitest';
import { accountTotal, netDisplay } from '../utils/overview';

describe('概览金额', () => {
  it('净额以标题表示方向，负数和持平时不会重复显示符号', () => {
    expect(netDisplay('10910.20')).toEqual({ label: '净收入', amount: '10910.20' });
    expect(netDisplay('-589.80')).toEqual({ label: '净支出', amount: '589.80' });
    expect(netDisplay('-0.00')).toEqual({ label: '收支持平', amount: '0.00' });
  });
  it('只加总当前币种的实际余额，含信用卡负余额，不加信用额度', () => {
    const accounts = ['28.10', '1452.10', '18840.00', '-1360'].map(balance => ({ currency: 'CNY', balance }));
    accounts.push({ currency: 'USD', balance: '990.99' });
    expect(accountTotal(accounts, 'CNY')).toBe('18960.2');
    expect(accountTotal(accounts, 'USD')).toBe('990.99');
    expect(accountTotal([], 'CNY')).toBe('0');
    accounts[0].balance = '';
    expect(accountTotal(accounts, 'CNY')).toBeNull();
  });
});

it('黄金只参与人民币资产合计，无报价时不虚构零市值', () => {
  const accounts = [{ currency: 'CNY', balance: '5.10' }, { currency: 'USD', balance: '1.23' }];
  expect(accountTotal(accounts, 'CNY', [{ balance: '20.90' }, { balance: '2' }])).toBe('28');
  expect(accountTotal(accounts, 'USD', [{ balance: null }])).toBe('1.23');
  expect(accountTotal(accounts, 'CNY', [{ balance: null }])).toBeNull();
});
