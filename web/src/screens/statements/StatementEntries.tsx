import { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronRight, FileSearch } from 'lucide-react';
import { useApp } from '../../AppContext';
import type { Entry } from '../../api/statements';
import { dateGroupLabel } from '../../utils/date';
import { canSelect, dailyGroups, selectSafe, writesRecord, type ReviewItem } from '../../utils/statements';
import { actionLabels, BulkEditor, EntryEditor, groupLabels, recordAmount } from './EntryEditor';

type Group = Entry['group'] | 'all' | 'applied';
const groups: [Group, string][] = [
  ['all', '全部'], ['new', groupLabels.new], ['suspect', groupLabels.suspect], ['correction', groupLabels.correction],
  ['matched', groupLabels.matched], ['extra', groupLabels.extra], ['ignored', groupLabels.ignored], ['applied', '已处理'],
];

function DayRows({ day, rows, initiallyOpen, readonly, describe, edit, change }: {
  day: string; rows: ReviewItem[]; initiallyOpen: boolean; readonly: boolean;
  describe: (row: ReviewItem) => string; edit: (row: ReviewItem) => void; change: (rows: ReviewItem[]) => void;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [limit, setLimit] = useState(60);
  const selected = rows.filter(row => row.checked).length;
  return <section className="stmt-day">
    <button type="button" className="stmt-day-heading" aria-expanded={open} onClick={() => setOpen(!open)}>
      <strong>{day ? dateGroupLabel(day) : '待补日期'}</strong>
      <span>{readonly || !selected ? rows.length + ' 笔' : '已选 ' + selected + ' / ' + rows.length}</span>
      {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
    </button>
    {open && <div className="ro-card stmt-entries">
      {rows.slice(0, limit).map(row => {
        const title = row.record.title || row.record.merchant || '待补名称';
        const selectable = canSelect(row);
        const detail = readonly || row.applied;
        const secondary = describe(row);
        const status = row.applied ? '已处理' : row.reviewed ? '待' + actionLabels[row.action] : groupLabels[row.group];
        const credit = row.record.type === 'income' || row.record.type === 'refund';
        return <article key={row.id} className="stmt-entry">
          {!detail && <button type="button" className="stmt-check" aria-pressed={row.checked}
            aria-label={(row.checked ? '取消选择' : selectable ? '选择' : '核对') + title}
            onClick={() => selectable ? change([{ ...row, checked: !row.checked }]) : edit(row)}>
            {selectable ? <span>{row.checked && <Check size={15} strokeWidth={3} aria-hidden />}</span>
              : <FileSearch size={19} aria-hidden />}
          </button>}
          <button className="stmt-entry-main" type="button" aria-haspopup="dialog" onClick={() => edit(row)}>
            <span className="stmt-entry-top">
              <strong>{title}</strong>
              <strong className="stmt-entry-amount" data-flow={credit ? 'income' : row.record.type}>{recordAmount(row.record)}</strong>
            </span>
            <span className="stmt-entry-info">
              <span data-review={!detail && !selectable}>{status}</span>
              {secondary && <span>{secondary}</span>}
            </span>
            {!detail && !selectable && row.reason && <span className="stmt-entry-note">{row.reason}</span>}
          </button>
        </article>;
      })}
      {rows.length > limit && <button type="button" className="text-button stmt-inline-action"
        onClick={() => setLimit(limit + 60)}>再显示 {Math.min(rows.length - limit, 60)} 笔</button>}
    </div>}
  </section>;
}

export function StatementEntries({ rows, change, readonly }: {
  rows: ReviewItem[]; change: (rows: ReviewItem[]) => void; readonly: boolean;
}) {
  const { accounts, book } = useApp();
  const [filter, setFilter] = useState<Group>('all');
  const [editing, setEditing] = useState<ReviewItem>();
  const [bulk, setBulk] = useState(false);
  const [expanded, setExpanded] = useState<boolean>();
  const accountNames = useMemo(() => new Map(accounts.map(item => [item.id, item.name])), [accounts]);
  const categoryNames = useMemo(() => new Map(book?.categories.map(item => [item.id, item.name])), [book?.categories]);
  const counts = useMemo(() => {
    const result = new Map<Group, number>();
    for (const row of rows) {
      const group = row.applied && !readonly ? 'applied' : row.group;
      result.set(group, (result.get(group) || 0) + 1);
    }
    result.set('all', rows.length);
    return result;
  }, [rows, readonly]);
  const selectedFilter = counts.has(filter) ? filter : 'all';
  const filtered = useMemo(() => rows.filter(row => selectedFilter === 'all' ||
    (row.applied && !readonly ? 'applied' : row.group) === selectedFilter), [selectedFilter, readonly, rows]);
  const days = useMemo(() => dailyGroups(filtered), [filtered]);
  const bulkItems = filtered.filter(item => !item.applied && item.checked && writesRecord(item));
  const editable = filtered.filter(canSelect);
  const all = editable.length > 0 && editable.every(item => item.checked);
  const replace = (next: ReviewItem[]) => {
    const updates = new Map(next.map(row => [row.id, row]));
    change(rows.map(row => updates.get(row.id) || row));
  };
  const describe = ({ record, posted_date, create_account, suggestion }: ReviewItem) => {
    const account = record.account_id ? accountNames.get(record.account_id) : create_account ? '新建' + suggestion?.name : '';
    const destination = record.to_account_id ? accountNames.get(record.to_account_id) : '';
    const category = record.type === 'transfer' ? '转账' : categoryNames.get(record.category_id || '');
    return [record.transaction_time, record.type === 'refund' && '退款', [account, destination].filter(Boolean).join(' → '),
      category, posted_date && posted_date !== record.date && '入账 ' + posted_date].filter(Boolean).join(' · ');
  };
  return <section className="stmt-list">
    <div className="stmt-tabs" role="group" aria-label="核对分组">
      {groups.map(([key, label]) => counts.has(key) && <button type="button" key={key} aria-pressed={selectedFilter === key}
        onClick={() => { setFilter(key); setExpanded(undefined); }}>{label} {counts.get(key)}</button>)}
    </div>
    <div className="stmt-tools">
      {!readonly && editable.length > 0 && <button type="button" onClick={() => replace(selectSafe(filtered, !all))}>
        {all ? '取消全选' : '全选可确认项'}
      </button>}
      {!readonly && bulkItems.length > 0 && <button type="button" onClick={() => setBulk(true)}>批量修改 ({bulkItems.length})</button>}
      {days.length > 1 && <button type="button" onClick={() => setExpanded(!(expanded ?? days.length <= 3))}>
        {(expanded ?? days.length <= 3) ? '全部收起' : '全部展开'}
      </button>}
    </div>
    {days.map(([day, entries], index) => <DayRows day={day} rows={entries} key={[selectedFilter, expanded, day].join('/')}
      initiallyOpen={expanded ?? (days.length <= 3 || index < 2)} readonly={readonly}
      describe={describe} edit={setEditing} change={replace} />)}
    {editing && <EntryEditor row={editing} related={!editing.target ? rows.find(row => row.id === editing.related_id) : undefined}
      readonly={readonly || !!editing.applied} close={() => setEditing(undefined)}
      onSave={row => { replace([row]); setEditing(undefined); }} />}
    {bulk && <BulkEditor items={bulkItems} close={() => setBulk(false)} onSave={next => { replace(next); setBulk(false); }} />}
  </section>;
}
