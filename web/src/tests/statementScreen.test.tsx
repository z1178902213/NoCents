import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Account, Route } from '../types';
import type { Batch, Entry } from '../api/statements';
import { StatementScreen } from '../screens/StatementScreen';
import { BottomNav } from '../components/BottomNav';
import { BatchReview } from '../screens/statements/BatchReview';
import { StatementProgress } from '../screens/statements/StatementHistory';

const bank: Account = {
  id: 'bank', book_id: 'book', type: 'bank', name: '测试卡', currency: 'CNY', opening_balance: '0',
  balance: '17.31', available_credit: '0', credit_limit: '0', anchor_date: '2026-12-31', anchor_balance: '22.00',
};
const item: Entry = {
  id: '1', group: 'new', action: 'create', reason: '', sources: [{ file: '明细.csv', row: 10 }],
  record: { title: '早餐', amount: '18.31', date: '2027-01-01', type: 'expense', currency: 'CNY',
    transaction_time: '08:10', account_id: 'bank', images: [], tags: [] },
  posted_date: '2027-01-02',
};
const batch: Batch = {
  id: 'batch', book_id: 'book', mode: 'batch', status: 'ready', created_at: '2027-01-01', updated_at: '2027-01-01',
  progress: 100, message: '待确认', files: ['明细.csv'], pending: 2, applied: 0, revision: 1, options: { mode: 'batch' },
  warnings: [], entries: [item, { ...item, id: '2', group: 'suspect', reason: '可能重复' }],
  mappings: [], changes: [], can_undo: false,
};
const testBook = { id: 'book', name: '日常', currency: 'CNY', categories: [], tags: [] };
const state = {
  route: { name: 'statement' } as Route,
  book: testBook as typeof testBook | null,
  connection: 'online', loading: false,
  accounts: [bank], preferences: { demoMode: false, serverUrl: '' },
  statements: { api: {}, list: [batch], cache: new Map(), input: null, error: '', loading: false },
};
vi.mock('../AppContext', () => ({ useApp: () => state }));

describe('批量补账与智能对账界面', () => {
  it('冷启动正在读取账本时，加号不会误开新建表单；确认没有账本后允许新建', () => {
    const book = state.book;
    try {
      state.book = null;
      state.connection = 'checking';
      const addButton = () => renderToStaticMarkup(<BottomNav current="home" />).match(/<button[^>]*aria-label="记一笔"[^>]*>/)?.[0];
      expect(addButton()).toContain('disabled');
      state.connection = 'online';
      expect(addButton()).not.toContain('disabled');
    } finally {
      state.connection = 'online';
      state.book = book;
    }
  });
  it('批量与对账可相互切换，文档和图片都支持多选；从账户进入时预选该账户', () => {
    state.route = { name: 'statement' };
    const upload = renderToStaticMarkup(<StatementScreen />);
    for (const label of ['批量补账', '智能对账', '从相册选图', '选择文件', '.csv', '.xlsx', '.pdf', '.zip', '.txt', '.tsv', 'text/tab-separated-values', 'multiple']) {
      expect(upload).toContain(label);
    }
    state.route = { name: 'reconcile', id: 'bank' };
    const reconcile = renderToStaticMarkup(<StatementScreen />);
    for (const label of ['测试卡', '账期', '期初余额', '期末余额', '基准日', '2026-12-31']) expect(reconcile).toContain(label);
    expect(reconcile).not.toContain('CNY');
  });
  it('历史展示账单来源、状态和待办数量；处理中显示服务端给出的实际阶段', () => {
    state.route = { name: 'batches' };
    const html = renderToStaticMarkup(<StatementScreen />);
    for (const label of ['记账批次', '明细.csv', '2 笔']) expect(html).toContain(label);
    const progress = renderToStaticMarkup(<StatementProgress batch={{ ...batch, status: 'processing', progress: 37, message: '正在核对第 3 页' }} />);
    expect(progress).toContain('37%');
    expect(progress).toContain('正在核对第 3 页');
    expect(progress).toContain('取消批次');
    const protectedProgress = renderToStaticMarkup(<StatementProgress batch={{ ...batch, status: 'queued', applied: 1 }} />);
    expect(protectedProgress).not.toContain('取消批次');
  });
  it('正常交易一键入账，疑似行不计入默认选中，部分失败时可重试', () => {
    state.route = { name: 'batch', id: batch.id };
    const html = renderToStaticMarkup(<BatchReview batch={{ ...batch, status: 'partial', warnings: ['第 3 页未读取'] }} onUpdate={() => {}} />);
    for (const label of ['早餐', '18.31', '08:10', '测试卡', '新增', '存疑', '确认入账 1 笔', '第 3 页未读取', '重试']) {
      expect(html).toContain(label);
    }
    expect(html).not.toContain('确认入账 2 笔');
    expect(html).not.toContain('撤销本批');
  });
  it('自动建卡前明确显示新账户名称和取消入口', () => {
    const next: Batch = { ...batch, entries: [{ ...item, suggestion: { name: '备用卡', type: 'bank' },
      record: { ...item.record, account_id: null } }] };
    const html = renderToStaticMarkup(<BatchReview batch={next} onUpdate={() => {}} />);
    expect(html).toContain('备用卡');
    expect(html).toContain('入账时新建');
    expect(html).toContain('取消新建');
    expect(html).toContain('重新核对');
  });
  it('已入账后只显示历史操作与安全撤销，缺页或缺期末不提供差额调整', () => {
    state.route = { name: 'batch', id: batch.id };
    const done: Batch = {
      ...batch, status: 'done', mode: 'reconcile', options: { mode: 'reconcile', account_id: bank.id, month: '2027-01' },
      entries: [{ ...item, applied: true }], pending: 0, applied: 1, can_undo: true,
      changes: [{ title: '早餐', action: 'create', amount: '18.31' }],
      balance: { currency: 'CNY', account_id: bank.id, opening: '0', closing: null, projected: '2', difference: '0.01',
        complete: false, can_adjust: false, reason: '缺少期末余额' },
    };
    const html = renderToStaticMarkup(<BatchReview batch={done} onUpdate={() => {}} />);
    for (const label of ['仅核对流水', '缺少期末余额', '撤销本批', '早餐']) expect(html).toContain(label);
    expect(html).not.toContain('确认入账');
    expect(html).not.toContain('调整差额');
    const undone = renderToStaticMarkup(<BatchReview batch={{ ...done, status: 'undone', can_undo: false }} onUpdate={() => {}} />);
    expect(undone).not.toContain('撤销本批');
    expect(undone).not.toContain('确认入账');
  });
});
