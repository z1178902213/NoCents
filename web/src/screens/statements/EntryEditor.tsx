import { useMemo, useState } from 'react';
import { useApp } from '../../AppContext';
import type { Entry, StatementAction } from '../../api/statements';
import { ChoiceField } from '../../components/ChoiceField';
import { ImageGrid } from '../../components/Images';
import { DiscardRecordChanges, RecordFields } from '../../components/RecordForm';
import { Button, Field, InlineNotice, Sheet } from '../../components/ui';
import type { RecordInput } from '../../types';
import { formatMoney, isPositiveAmount } from '../../utils/money';
import { receiptItems } from '../../utils/receiptItems';
import { categoryChoices } from '../../utils/recordCategories';
import { normalizeRecordInput } from '../../utils/recordForm';
import { applyBulk, reviewError, statementSource, writesRecord, type ReviewItem } from '../../utils/statements';
import { accountOptions } from './StatementFields';

export const groupLabels: Record<Entry['group'], string> = {
  new: '新增', matched: '已匹配', suspect: '存疑', correction: '有差异', extra: '账本多出', ignored: '已忽略',
};
export const actionLabels: Record<StatementAction, string> = {
  create: '新增', link: '关联', replace: '更正', dismiss: '忽略', delete: '删除',
};
const types = { expense: '支出', income: '收入', refund: '退款', transfer: '转账' };

export function recordAmount(record: RecordInput) {
  if (!isPositiveAmount(record.amount)) return '待补金额';
  const sign = record.type === 'expense' ? '-' : record.type === 'transfer' ? '' : '+';
  return sign + formatMoney(record.amount.replace(/^\+/, ''), record.currency);
}

function Evidence({ row }: { row: ReviewItem }) {
  const { book } = useApp();
  return <div className="stmt-proof">
    {row.sources.map((source, index) => {
      const photo = source.image?.startsWith('/api/files/' + book?.id + '/') ? source.image : '';
      return <div className="stmt-proof-line" key={index}>
        {photo && <ImageGrid images={[photo]} compact title="账单凭证" focusY={source.position} />}
        <span>
          {source.channel && <strong>{source.channel}</strong>}
          <span>{statementSource(source)}</span>
          {photo && source.position != null && <span>点图定位交易</span>}
        </span>
      </div>;
    })}
  </div>;
}

function RecordSnapshot({ label, record }: { label: string; record: RecordInput }) {
  const { accounts } = useApp();
  const account = (id?: string | null) => accounts.find(item => item.id === id)?.name;
  const accountLabel = [account(record.account_id), account(record.to_account_id)].filter(Boolean).join(' → ');
  return <div className="stmt-snapshot">
    <div className="stmt-split"><strong>{label} · {record.title || record.merchant || '未命名'}</strong>
      <strong>{recordAmount(record)}</strong></div>
    <span className="stmt-muted">{[record.date, record.transaction_time, types[record.type], accountLabel].filter(Boolean).join(' · ')}</span>
  </div>;
}

export function EntryEditor({ row, related, readonly, onSave, close }: {
  row: ReviewItem; related?: ReviewItem; readonly: boolean; onSave: (row: ReviewItem) => void; close: () => void;
}) {
  const { accounts } = useApp();
  const [draft, setDraft] = useState(row);
  const [decided, setDecided] = useState(row.reviewed || row.group === 'new' || row.group === 'matched');
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState('');
  const patch = (change: Partial<ReviewItem>) => { setDraft({ ...draft, ...change }); setError(''); };
  const originals = [...new Map([...(row.target ? [row.target] : []), ...row.alternatives || []].map(item => [item.id, item])).values()];
  const chosen = originals.find(item => item.id === draft.target_id);
  const targets = originals.map(item => ({
    value: item.id, label: [item.date, item.transaction_time, item.title, recordAmount(item)].filter(Boolean).join(' · '),
  }));
  const extra = row.group === 'extra';
  const actions: { key: StatementAction; label: string }[] = extra
    ? [{ key: 'dismiss', label: '保留原账' }, { key: 'delete', label: '删除原账' }]
    : [];
  if (!extra) {
    if (related || targets.length) actions.push({ key: 'link', label: related ? '同一笔' : '关联原账' });
    actions.push({ key: 'create', label: targets.length || related ? '另记一笔' : '新增流水' });
    if (targets.length) actions.push({ key: 'replace', label: '按账单更正' });
    actions.push({ key: 'dismiss', label: '忽略此笔' });
  }
  const choose = (action: StatementAction) => {
    setDecided(true);
    patch({ action, target_id: action === 'link' && related ? undefined : draft.target_id || row.target?.id,
      replace_adjustment: action === 'create' && draft.replace_adjustment });
  };
  const save = () => {
    const record = normalizeRecordInput(draft.record).record;
    const next = { ...draft, record, reviewed: true, checked: true };
    if (record.items?.length) record.items = receiptItems(record).items;
    const problem = reviewError(related ? [next, related] : [next]);
    if (problem) return setError(problem);
    const to = accounts.find(item => item.id === record.to_account_id);
    if (writesRecord(next) && to && to.currency !== record.currency && !isPositiveAmount(record.to_amount)) {
      return setError('请填写实际转入金额');
    }
    onSave(next);
  };
  const beforeDismiss = () => {
    if (!readonly && draft !== row) { setDiscard(true); return false; }
    return true;
  };
  const editing = !readonly && decided && writesRecord(draft);
  const replace = row.replaces_adjustment;
  return <>
    <Sheet open className="stmt-sheet" title={readonly ? '流水来源' : '核对流水'} onClose={close} beforeDismiss={beforeDismiss}
      footer={!readonly && <>
        {error && <p className="field-error" role="alert">{error}</p>}
        <Button size="large" disabled={!decided} onClick={save}>保存到待确认列表</Button>
      </>}>
      <div className="stmt-fields">
        <RecordSnapshot label={extra ? '原账' : '账单'} record={row.record} />
        {row.posted_date && <span className="stmt-muted">入账日 {row.posted_date}</span>}
        {row.reason && <p>{row.reason}</p>}
        {related && <RecordSnapshot label="本批另一笔" record={related.record} />}
        {chosen && !extra && <RecordSnapshot label="账本原记录" record={chosen} />}
        <Evidence row={row} />
        {!readonly && <div className="stmt-actions" role="group" aria-label="处理方式">
          {actions.map(({ key, label }) => <button type="button" key={key} aria-pressed={decided && draft.action === key}
            onClick={() => choose(key)}>{label}</button>)}
        </div>}
        {!readonly && decided && (draft.action === 'link' || draft.action === 'replace') && targets.length > 0 &&
          <Field label="选择原账">
            <ChoiceField label="原账" value={draft.target_id || ''} onChange={id => patch({ target_id: id || undefined })}
              options={related && draft.action === 'link' ? [{ value: '', label: '本批另一笔' }, ...targets] : targets} />
          </Field>}
        {!readonly && decided && draft.action === 'delete' &&
          <InlineNotice tone="warning">提交时将删除账本中的这笔流水。</InlineNotice>}
        {!readonly && decided && draft.action === 'replace' &&
          <InlineNotice tone="warning">提交时将用以下内容更正原账，请核对金额、日期和账户。</InlineNotice>}
        {editing && <>
          {draft.action === 'create' && replace && <div>
            <label className="stmt-check-line">
              <input type="checkbox" checked={!!draft.replace_adjustment} onChange={event => patch({ replace_adjustment: event.target.checked })} />
              补记并冲回原调整
            </label>
            <p className="stmt-muted">{replace.date} · {formatMoney(replace.amount, row.record.currency)} · {replace.reason}</p>
          </div>}
          {draft.suggestion && !draft.record.account_id && <label className="stmt-check-line">
            <input type="checkbox" checked={!!draft.create_account} onChange={event => patch({ create_account: event.target.checked })} />
            入账时创建账户「{draft.suggestion.name}」
          </label>}
          <RecordFields receipt allowFlow={false} value={draft.record}
            onChange={record => patch({ record, create_account: !record.account_id && draft.create_account })} />
        </>}
      </div>
    </Sheet>
    <DiscardRecordChanges open={discard} onContinue={() => setDiscard(false)} onDiscard={close} />
  </>;
}

export function BulkEditor({ items, close, onSave }: {
  items: ReviewItem[]; close: () => void; onSave: (rows: ReviewItem[]) => void;
}) {
  const { accounts, book } = useApp();
  const categories = useMemo(() => categoryChoices(book?.categories || []), [book?.categories]);
  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const account = accounts.find(item => item.id === accountId);
  const next = applyBulk(items, { account, category_id: categoryId });
  const count = next.filter((item, index) => item !== items[index]).length;
  const compatible = accounts.filter(item => items.some(row => row.record.currency === item.currency && row.record.to_account_id !== item.id));
  return <Sheet open title="批量修改" className="stmt-sheet" onClose={close}
    footer={<Button size="large" disabled={!count} onClick={() => onSave(next)}>应用到 {count} 笔</Button>}>
    <div className="stmt-fields">
      <Field label="账户">
        <ChoiceField label="账户" value={accountId} onChange={setAccountId}
          options={[{ value: '', label: '保持原账户' }, ...accountOptions(compatible)]} />
      </Field>
      <Field label="主分类">
        <ChoiceField label="主分类" value={categoryId} onChange={setCategoryId}
          options={[{ value: '', label: '保持原分类' }, ...categories]} />
      </Field>
      <p className="stmt-muted">只改当前列表选中的新增和更正项。账户限同币种，转账只改转出账户，保留原标签和关联分类。</p>
    </div>
  </Sheet>;
}
