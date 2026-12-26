import { describe, expect, it } from 'vitest';
import { monthRange } from '../utils/date';
import { accountTotal, netDisplay, overviewBudget, overviewNet, pendingRecognitions } from '../utils/overview';

describe('月预算日均', () => {
  const summary = { budget: '3100', budget_remaining: '600', expense: '2500' };
  const december = monthRange('2026-12');

  it('整月日均固定，剩余日均从今天算到月末，最后一天保留一天', () => {
    expect(overviewBudget(summary, december, '2026-12-26')).toMatchObject({ dailyBudget: '100', dailyAvailable: '100' });
    expect(overviewBudget(summary, december, '2026-12-31')).toMatchObject({ dailyBudget: '100', dailyAvailable: '600' });
  });
  it('过去月份没有可用天数，未来月份按整月计算，区分闰年', () => {
    expect(overviewBudget(summary, december, '2027-01-01')).toMatchObject({ dailyBudget: '100', dailyAvailable: null });
    expect(overviewBudget(summary, monthRange('2028-02'), '2027-12-31')).toMatchObject({
      dailyBudget: '106.9', dailyAvailable: '20.69',
    });
    expect(overviewBudget(summary, monthRange('2027-02'), '2027-02-01')).toMatchObject({
      dailyBudget: '110.71', dailyAvailable: '21.43',
    });
  });
  it('超支仍显示超出金额，可用为零，净退款保留实际余额，未设预算不展示', () => {
    const over = { ...summary, budget_remaining: '-1', expense: '3101' };
    expect(overviewBudget(over, december, '2026-12-01')).toMatchObject({ remaining: '-1', overBudget: true, dailyAvailable: '0' });
    const refund = { ...summary, budget_remaining: '3120', expense: '-20' };
    expect(overviewBudget(refund, december, '2026-12-26')).toMatchObject({ dailyAvailable: '520', usage: 0 });
    expect(overviewBudget({ ...summary, budget: '0' }, december, '2026-12-01')).toBeNull();
  });
});

it('首次未识别出账目的原图可从概览找回，已删账的空任务不再出现', () => {
  const done = { id: 'deleted', status: 'done' as const, result: [] };
  const result = pendingRecognitions([done, { ...done, id: 'empty', no_candidates: true }], [], []);
  expect(result.rows.map(row => row.task.id)).toEqual(['empty']);
});

describe('概览金额', () => {
  it('概览净收入始终保留负号，正值和零没有额外符号', () => {
    expect(overviewNet('-589.80')).toEqual({ amount: '-589.80', tone: 'out' });
    expect(overviewNet('+10910.20')).toEqual({ amount: '10910.20', tone: 'in' });
    expect(overviewNet('-0.00')).toEqual({ amount: '0.00', tone: 'flat' });
    expect(overviewNet('-0.01')).toEqual({ amount: '-0.01', tone: 'out' });
  });
  it('统计页保留原来的方向标题', () => {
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

it('概览可以找回所有未处理任务，已入账或移除的候选不再计数', () => {
  const result = pendingRecognitions([
    { id: 'uploaded', status: 'done', result: [{ source_id: 'saved' }] },
    { id: 'pending', status: 'done', result: [{ source_id: 'dismissed' }, { source_id: 'first' }, { source_id: 'second' }] },
    { id: 'waiting', status: 'queued', result: [] },
    { id: 'local-failure', status: 'failed', result: [] },
    { id: 'failed', status: 'failed', result: [] },
  ], [{ source_id: 'saved' }], ['dismissed']);
  expect(result.rows.map(row => [row.task.id, row.title])).toEqual([
    ['pending', '2 笔待核对'], ['waiting', '等待识别'], ['local-failure', '图片上传失败'], ['failed', '图片识别失败'],
  ]);
  expect(result.summary).toBe('2 笔待核对 · 1 组识别中 · 2 组失败');
});
