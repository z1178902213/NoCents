import type { Balance, BatchSummary, ColumnMap, Decision, Entry, Source } from '../api/statements';
import type { Account } from '../types';
import { todayISO } from './date';
import { compareAmounts, isPositiveAmount, subtractAmounts, sumAmounts } from './money';

export interface ReviewItem extends Entry {
  checked: boolean;
  reviewed: boolean;
  target_id?: string;
  create_account?: boolean;
  replace_adjustment?: boolean;
}

export function isProcessing({ status }: BatchSummary) {
  return status === 'queued' || status === 'processing';
}

export function transferredTask(row: Pick<BatchSummary, 'status' | 'pending' | 'applied'> & { entries?: Entry[] }) {
  // Ignored transactions are visible in the details but excluded from both summary counts.
  return ['ready', 'partial', 'done'].includes(row.status) && !!(row.pending || row.applied || row.entries?.length);
}

export function writesRecord({ action }: Entry) {
  return action === 'create' || action === 'replace';
}

function invalidRecord({ record, create_account }: ReviewItem) {
  if (!isPositiveAmount(record.amount)) return '请核对金额';
  if (!record.title?.trim()) return '请补充名称';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(record.date)) return '请补充交易日期';
  if (!record.currency) return '请核对币种';
  if (record.type === 'transfer' && ((!record.account_id && !create_account) || !record.to_account_id ||
      record.account_id === record.to_account_id)) return '请核对转出与转入账户';
  return '';
}

export function canSelect(row: ReviewItem) {
  if (row.applied) return false;
  if (row.reviewed) return true;
  if (row.group === 'new' && row.action === 'create') return !invalidRecord(row);
  return row.group === 'matched' && row.action === 'link' && Boolean(row.target_id || row.related_id);
}

export function initialReview(entries: Entry[], previous: ReviewItem[] = [], keepEdits = true): ReviewItem[] {
  const existing = new Map(keepEdits ? previous.map(row => [row.id, row]) : []);
  return entries.map(entry => {
    const prior = existing.get(entry.id);
    if (prior && !entry.applied && !prior.applied) {
      return { ...entry, checked: prior.checked, reviewed: prior.reviewed, action: prior.action,
        record: prior.record, target_id: prior.target_id, create_account: prior.create_account,
        replace_adjustment: prior.replace_adjustment && prior.replaces_adjustment?.id === entry.replaces_adjustment?.id };
    }
    const row = { ...entry, target_id: entry.target?.id, checked: false, reviewed: false,
      create_account: !entry.applied && entry.group === 'new' && !!entry.suggestion?.name && !entry.record.account_id };
    row.checked = canSelect(row);
    return row;
  });
}

export function selectSafe(rows: ReviewItem[], checked: boolean) {
  return rows.map(row => ({ ...row, checked: checked && canSelect(row) }));
}

export function decisionList(rows: ReviewItem[]): Decision[] {
  return rows.filter(row => !row.applied && row.checked).map(row => {
    const { id, action, target_id, record } = row;
    return {
      id, action,
      ...(action !== 'create' && action !== 'dismiss' && target_id ? { target_id } : {}),
      ...(writesRecord(row) ? { record } : {}),
      ...(writesRecord(row) && row.create_account && row.suggestion && !record.account_id ? { create_account: true } : {}),
      ...(row.action === 'create' && row.replaces_adjustment && row.replace_adjustment ? { replace_adjustment: true } : {}),
    };
  });
}

export function reviewError(rows: ReviewItem[]) {
  const byId = new Map(rows.map(row => [row.id, row]));
  for (const row of rows) {
    if (!row.checked || row.applied) continue;
    const { action, target_id, related_id, record } = row;
    if ((action === 'replace' || action === 'delete') && !target_id) return '请选择要处理的原账';
    if (action === 'link' && !target_id) {
      const other = related_id && byId.get(related_id);
      if (!other || (!other.applied && !other.checked) || other.action === 'delete' || other.action === 'dismiss') {
        return '标为同一笔时，请同时选择对应的流水';
      }
    }
    if (writesRecord(row)) {
      const reason = invalidRecord(row);
      if (reason) return [record.title, reason].filter(Boolean).join(' · ');
    }
  }
  return '';
}

export function dailyGroups(rows: ReviewItem[]) {
  const groups = new Map<string, ReviewItem[]>();
  for (const item of rows) {
    const date = item.record.date?.slice(0, 10) || '';
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date)!.push(item);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => (b.record.transaction_time || '').localeCompare(a.record.transaction_time || ''));
  }
  return [...groups.entries()].sort(([a], [b]) => b.localeCompare(a));
}

export interface BulkChange {
  account?: Pick<Account, 'id' | 'currency'>;
  category_id?: string;
}

export function applyBulk(rows: ReviewItem[], { account, category_id }: BulkChange) {
  return rows.map(row => {
    if (!row.checked || row.applied || !writesRecord(row)) return row;
    const { record } = row;
    const setAccount = !!account && account.currency === record.currency && account.id !== record.to_account_id;
    const setCategory = !!category_id && record.type !== 'transfer';
    if (!setAccount && !setCategory) return row;
    return {
      ...row, ...(setAccount && { create_account: false }),
      record: {
        ...record, ...(setAccount && { account_id: account.id }),
        ...(setCategory && { category_id,
          additional_category_ids: record.additional_category_ids?.filter(id => id !== category_id) }),
      },
    };
  });
}

export function summarizeDecisionAmounts(rows: ReviewItem[]) {
  const groups = new Map<string, { income: string[]; expense: string[]; refund: string[] }>();
  for (const row of rows) {
    if (row.applied || !row.checked || row.action !== 'create') continue;
    const { type, currency, amount } = row.record;
    if (type === 'transfer' || !isPositiveAmount(amount)) continue;
    if (!groups.has(currency)) groups.set(currency, { income: [], expense: [], refund: [] });
    groups.get(currency)![type].push(amount);
  }
  return [...groups].map(([currency, { income, expense, refund }]) => ({
    currency, income: sumAmounts(income), expense: subtractAmounts(sumAmounts(expense), sumAmounts(refund)),
  }));
}

export function statementSource(source: Source) {
  return [source.file, source.sheet, source.page && source.page > 0 && '第 ' + source.page + ' 页',
    source.row > 0 && '第 ' + source.row + ' 行', source.reference && '流水号 ' + source.reference].filter(Boolean).join(' · ');
}

export function sourceScrollTop(position: number, height: number, viewport: number) {
  if (!Number.isFinite(position) || position < 0 || position > 1) return 0;
  return Math.max(0, Math.min(position * height - viewport / 2, height - viewport));
}

export function balanceState(balance: Balance, committed: boolean) {
  if (!balance.complete || !balance.closing || !balance.projected || !balance.difference) return '仅核对流水';
  if (compareAmounts(balance.difference, '0') !== 0) return '存在差额';
  return committed ? '余额相符' : '预计相符';
}

export function validAnchorDate(value: string, today = todayISO()) {
  return !value || value <= today;
}

export function validBalance(value: string) {
  return !value || /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value);
}

export function anchorUpdate(previous: Pick<Account, 'anchor_date' | 'anchor_balance'>, date: string, balance: string) {
  if ((previous.anchor_date || '') === date && (!date || balance === (previous.anchor_balance || ''))) return {};
  if (!date) return { anchor_date: null, anchor_balance: null };
  return { anchor_date: date, anchor_balance: balance.replace(/\.$/, '') || null };
}

export function mappingProblem(map: ColumnMap, size: number) {
  const indices = Object.values(map);
  if (indices.some(index => !Number.isInteger(index) || index < 0 || index >= size)) return '有无效的列，请重新选择';
  if (indices.length !== new Set(indices).size) return '列不能重复使用';
  if (map.date == null && map.posted_date == null) return '请选择日期或入账日';
  const split = map.income_amount != null || map.expense_amount != null;
  if (map.amount == null && !split) return '请选择金额或收入、支出列';
  if (map.amount != null && split) return '不能同时使用金额和分开的收入、支出列';
  return '';
}
