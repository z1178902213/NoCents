import { describe, expect, it } from 'vitest';
import type { AccountRecord, RecordInput } from '../types';
import type { Balance, Entry } from '../api/statements';
import {
  anchorUpdate, applyBulk, balanceState, dailyGroups, decisionList, initialReview, mappingProblem, validAnchorDate, validBalance,
  reviewError, selectSafe, sourceScrollTop, statementSource, summarizeDecisionAmounts, transferredTask,
} from '../utils/statements';

const purchase: RecordInput = {
  title: '早餐', date: '2027-01-01', transaction_time: '08:00', type: 'expense',
  amount: '12.10', currency: 'CNY', tags: [], images: [], account_id: 'cash',
};
const target: AccountRecord = { ...purchase, id: 'old', book_id: 'book' };
function entry(id: string, change: Partial<Entry> = {}): Entry {
  return { id, group: 'new', reason: '', action: 'create', sources: [], record: purchase, ...change };
}
const known = entry('ok', { group: 'matched', target, action: 'link' });
const doubtful = entry('maybe', { group: 'suspect', action: 'create', target });

describe('批量补账审核', () => {
  it('从识图转批次仅在产生实际结果后移出原待办，未读、失败和撤销均保留', () => {
    const empty = { status: 'partial' as const, pending: 0, applied: 0 };
    expect(transferredTask(empty)).toBe(false);
    expect(transferredTask({ ...empty, status: 'ready', entries: [] })).toBe(false);
    expect(transferredTask({ ...empty, entries: [entry('skip', { group: 'ignored' })] })).toBe(true);
    expect(transferredTask({ ...empty, pending: 2 })).toBe(true);
    expect(transferredTask({ ...empty, status: 'done', applied: 3 })).toBe(true);
    for (const status of ['queued', 'processing', 'failed', 'undone'] as const) {
      expect(transferredTask({ ...empty, status, applied: 1 })).toBe(false);
    }
  });
  it('同额不合并，按交易日跨年分组，未知日期不借用入账日', () => {
    const rows = initialReview([
      entry('old', { record: { ...purchase, date: '2026-12-31' }, posted_date: '2027-01-03' }),
      entry('first'), entry('second'), entry('later', { record: { ...purchase, transaction_time: '11:00' } }),
      entry('unknown', { record: { ...purchase, date: '' } }),
    ]);
    expect(dailyGroups(rows).map(([day, rows]) => [day, rows.map(row => row.id)])).toEqual([
      ['2027-01-01', ['later', 'first', 'second']], ['2026-12-31', ['old']], ['', ['unknown']],
    ]);
    expect(rows[4].checked).toBe(false);
  });

  it('默认仅提交完整的新增和已匹配，疑似、需更正、账本多出、残缺转账和已处理项都留待核对', () => {
    const rows = initialReview([entry('one'), known, doubtful, entry('applied', { applied: true }),
      entry('failed', { group: 'ignored', action: 'dismiss' }),
      entry('replace', { group: 'correction', action: 'replace', target }),
      entry('delete', { group: 'extra', action: 'delete', target }),
      entry('transfer', { record: { ...purchase, type: 'transfer' } }),
    ]);
    const wanted = [
      { id: 'one', action: 'create', record: purchase },
      { id: 'ok', action: 'link', target_id: 'old' },
    ];
    expect(reviewError(rows)).toBe('');
    expect(decisionList(rows)).toEqual(wanted);
    expect(decisionList(selectSafe(rows, false))).toEqual([]);
    expect(decisionList(selectSafe(selectSafe(rows, false), true))).toEqual(wanted);
  });

  it('旧账关联与跨图关联独立处理，无法关联时拦截该选择', () => {
    const rows = initialReview([entry('first'), { ...doubtful, related_id: 'first', target: undefined }]);
    rows[1] = { ...rows[1], checked: true, action: 'link' };
    expect(decisionList(rows)[1]).toEqual({ id: 'maybe', action: 'link' });
    expect(reviewError(rows)).toBe('');
    rows[0].checked = false;
    expect(reviewError(rows)).toContain('同一笔');
    rows[0].applied = true;
    expect(reviewError(rows)).toBe('');
    rows[1].action = 'replace';
    expect(reviewError(rows)).toContain('原账');
  });

  it('只有明确选择补记并冲回旧调整才发送冲回标志，改为关联或无旧调整时不携带', () => {
    const [row] = initialReview([{ ...doubtful, replaces_adjustment: {
      id: 'old-adjustment', date: '2027-01-01', amount: '-12.10', reason: '当日差额',
    } }]);
    expect(decisionList([row])).toEqual([]);
    const checked = { ...row, checked: true, reviewed: true };
    expect(decisionList([checked])[0].replace_adjustment).toBeUndefined();
    const replace = { ...checked, replace_adjustment: true };
    expect(decisionList([replace])[0].replace_adjustment).toBe(true);
    expect(decisionList([{ ...replace, action: 'link' }])[0].replace_adjustment).toBeUndefined();
    expect(decisionList([{ ...replace, replaces_adjustment: undefined }])[0].replace_adjustment).toBeUndefined();
  });

  it('部分处理后能继续改未提交项，不把旧版已处理行或已消失行带入下次确认', () => {
    const rows = initialReview([entry('one'), doubtful, entry('lost')]);
    rows[1] = { ...rows[1], checked: true, reviewed: true, action: 'link', target_id: target.id };
    const resumed = initialReview([entry('one', { applied: true }), doubtful], rows);
    expect(decisionList(resumed)).toEqual([{ id: 'maybe', action: 'link', target_id: 'old' }]);
    expect(resumed[0].checked).toBe(false);
    expect(decisionList(initialReview([doubtful], rows.map(row => ({
      ...row, record: { ...row.record, amount: '99' },
    })), false))).toEqual([]);
  });

  it('批量修改只作用于已选待写入的同币种项，保留标签和关联分类，原账关联不受影响', () => {
    const rows = initialReview([
      entry('local', { record: { ...purchase, tags: ['通勤'], additional_category_ids: ['tea', 'milk'] } }),
      known, doubtful, entry('foreign', { record: { ...purchase, currency: 'USD' } }),
    ]);
    const result = applyBulk(rows, { account: { id: 'new', currency: 'CNY' }, category_id: 'tea' });
    expect(result[0].record).toMatchObject({ account_id: 'new', tags: ['通勤'], category_id: 'tea', additional_category_ids: ['milk'] });
    expect(result[1]).toEqual(rows[1]);
    expect(result[2]).toEqual(rows[2]);
    expect(result[3].record).toMatchObject({ account_id: 'cash', currency: 'USD', category_id: 'tea' });
    expect(rows[0].record.account_id).toBe('cash');
  });

  it('批量修改不把同一账户变成转出与转入双方，明确的新账户预选并允许取消或改用已有账户', () => {
    const rows = initialReview([
      entry('proposed', { record: { ...purchase, account_id: null }, suggestion: { name: '旅行卡', type: 'bank' } }),
      entry('transfer', { record: { ...purchase, type: 'transfer', to_account_id: 'bank' } }),
    ]);
    expect(decisionList(rows)[0].create_account).toBe(true);
    expect(decisionList([{ ...rows[0], create_account: false }])[0].create_account).toBeUndefined();
    const changed = applyBulk(rows, { account: { id: 'bank', currency: 'CNY' }, category_id: 'tea' });
    expect(decisionList(changed)[0].create_account).toBeUndefined();
    expect(changed[1]).toEqual(rows[1]);
  });

  it('试算按原币种精确汇总新增，退款冲减支出，转账、关联与未选行不增加消费', () => {
    const rows = initialReview([entry('one'), entry('two', { record: { ...purchase, type: 'refund', amount: '12.09' } }),
      entry('other', { record: { ...purchase, currency: 'USD', type: 'income', amount: '15.00' } }),
      known, doubtful, entry('transfer', { record: { ...purchase, type: 'transfer', to_account_id: 'bank' } }),
    ]);
    expect(summarizeDecisionAmounts(rows)).toEqual([
      { currency: 'CNY', income: '0', expense: '0.01' }, { currency: 'USD', income: '15', expense: '0' },
    ]);
  });

  it('凭证同时定位文件、工作表、页码、行号与参考号，避免无依据的坐标', () => {
    expect(statementSource({ file: '一月.xlsx', sheet: '收支', page: 2, row: 7, reference: '1234' }))
      .toEqual('一月.xlsx · 收支 · 第 2 页 · 第 7 行 · 流水号 1234');
    expect(statementSource({ file: '截图.png', row: 0 })).toBe('截图.png');
  });
  it('查看长截图时居中交易位置，首末行保持在可见范围，不使用越界提示', () => {
    expect(sourceScrollTop(.66, 4000, 480)).toBe(2400);
    expect(sourceScrollTop(0, 4000, 480)).toBe(0);
    expect(sourceScrollTop(1, 4000, 480)).toBe(3520);
    expect(sourceScrollTop(.9, 240, 480)).toBe(0);
    expect(sourceScrollTop(12, 4000, 480)).toBe(0);
  });
});

describe('余额与账单映射', () => {
  it('基准日可选今天或历史日期，未来日期在上传前提示', () => {
    expect(validAnchorDate('', '2027-01-02')).toBe(true);
    expect(validAnchorDate('2026-12-31', '2027-01-02')).toBe(true);
    expect(validAnchorDate('2027-01-02', '2027-01-02')).toBe(true);
    expect(validAnchorDate('2027-01-03', '2027-01-02')).toBe(false);
  });
  it('未改余额基准不重置历史，选日期可让服务锁定当日日终，清空日期显式删除基准', () => {
    const existing = { anchor_date: '2026-12-31', anchor_balance: '-12.00' };
    expect(anchorUpdate(existing, '2026-12-31', '-12.00')).toEqual({});
    expect(anchorUpdate(existing, '2027-01-01', '')).toEqual({ anchor_date: '2027-01-01', anchor_balance: null });
    expect(anchorUpdate(existing, '2027-01-01', '-0.01')).toEqual({ anchor_date: '2027-01-01', anchor_balance: '-0.01' });
    expect(anchorUpdate(existing, '', '-12.00')).toEqual({ anchor_date: null, anchor_balance: null });
    expect(anchorUpdate({}, '', '')).toEqual({});
    for (const ok of ['0', '+1', '-3.01', '.12', '1.', '']) expect(validBalance(ok)).toBe(true);
    for (const bad of ['-', '.', '+', '1.2.3', '1e2', '文字']) expect(validBalance(bad)).toBe(false);
  });
  const balance: Balance = {
    account_id: 'bank', currency: 'CNY', opening: '0', closing: '1.00', projected: '1', difference: '0.00',
    complete: true, can_adjust: false, reason: '',
  };
  it('未确认前只显示预计值，缺页、无期末或缺试算值时不能展示已对平或调整', () => {
    expect(balanceState(balance, false)).toBe('预计相符');
    expect(balanceState(balance, true)).toBe('余额相符');
    expect(balanceState({ ...balance, complete: false }, true)).toBe('仅核对流水');
    expect(balanceState({ ...balance, closing: null }, false)).toBe('仅核对流水');
    expect(balanceState({ ...balance, difference: null }, true)).toBe('仅核对流水');
    expect(balanceState({ ...balance, difference: '0.01' }, false)).toBe('存在差额');
  });
  it('允许第 0 列日期、入账日与分列借贷，重复、越界、缺失和混用金额列不可提交', () => {
    expect(mappingProblem({ date: 0, amount: 1 }, 2)).toBe('');
    expect(mappingProblem({ posted_date: 2, income_amount: 1, expense_amount: 0 }, 3)).toBe('');
    expect(mappingProblem({ date: 0, amount: 0 }, 2)).toContain('重复');
    expect(mappingProblem({ date: 0, amount: 2 }, 2)).toContain('无效');
    expect(mappingProblem({ date: 0 }, 2)).toContain('金额');
    expect(mappingProblem({ amount: 0 }, 2)).toContain('日期');
    expect(mappingProblem({ date: 0, amount: 1, income_amount: 2 }, 3)).toContain('同时');
  });
});
