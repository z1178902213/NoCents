import { describe, expect, it } from 'vitest';
import { accountTotal, netDisplay, overviewNet, pendingRecognitions } from '../utils/overview';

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
