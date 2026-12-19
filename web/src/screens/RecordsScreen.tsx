import { HelpBubble } from '../components/HelpBubble';
import { ChoiceField } from '../components/ChoiceField';
import { DatePicker } from '../components/DatePicker';
import { resolveAccountIcon } from '../utils/accountIcons';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Search, SearchX, SlidersHorizontal, X } from 'lucide-react';
import { useApp } from '../AppContext';
import { RecordRow } from '../components/Records';
import { BackButton, Button, EmptyState, Field, IconButton, InlineNotice, LoadingBlock, Sheet } from '../components/ui';
import { dateGroupLabel, formatDate, formatMonth, monthRange, type DateRange } from '../utils/date';
import '../styles/journal.css';
import { compareAmounts, formatMoney, sumAmounts } from '../utils/money';
import { categoryMatches } from '../utils/categoryReport';
import { categoryChoices } from '../utils/recordCategories';
import { tagChoices } from '../utils/taxonomyTree';
import { filterRecords, netExpense } from '../utils/records';
import type { AccountRecord, RecordQuery, RecordType } from '../types';

const recordTypes = [{ value: '', label: '全部' }, { value: 'expense', label: '支出' }, { value: 'income', label: '收入' }, { value: 'transfer', label: '转账/还款' }, { value: 'refund', label: '退款' }];
const reportTypes = recordTypes.filter(item => !item.value || item.value === 'expense' || item.value === 'refund');

function rangeLabel({ start, end }: DateRange) {
  const label = (date: string) => formatDate(date, date.slice(0, 4) !== String(new Date().getFullYear()));
  if (start && end) {
    if (start === end) return label(start);
    const month = start.slice(0, 7);
    if (start.endsWith('-01') && end === monthRange(month).end) return formatMonth(month);
    return `${label(start)} 至 ${label(end)}`;
  }
  if (start) return `${label(start)}起`;
  if (end) return `截至${label(end)}`;
  return '全部日期';
}

function DayTotals({ records, allocations }: { records: AccountRecord[]; allocations?: Map<string, string> }) {
  const currency = records[0].currency;
  if (records.length < 2 || records.some(record => record.currency !== currency)) return null;
  const income = sumAmounts(records.filter(record => record.type === 'income').map(record => record.amount));
  const expense = netExpense(records, allocations);
  return <div className="journal-totals">
    {income !== '0' && <span>收 {formatMoney(income, currency)}</span>}
    {expense !== '0' && <span>{expense.startsWith('-') ? '净退款' : '支'} {formatMoney(expense.replace(/^-/, ''), currency)}</span>}
  </div>;
}

export function RecordsScreen() {
  const { book, records, accounts, route, navigate, connection, loading } = useApp();
  const [query, setQuery] = useState<RecordQuery>(route.recordPreset || {});
  const [search, setSearch] = useState(route.recordPreset?.query || '');
  const [draftRange, setDraftRange] = useState<DateRange | null>(null);
  const categoryOptions = useMemo(() => categoryChoices(book?.categories || []), [book?.categories]);
  const tagOptions = useMemo(() => {
    const tags = new Set(book?.tags);
    for (const record of records) {
      if (record.book_id !== book?.id) continue;
      record.tags.forEach(tag => tags.add(tag));
      record.items?.forEach(item => item.tags?.forEach(tag => tags.add(tag)));
    }
    if (query.tag) tags.add(query.tag);
    return [...tags];
  }, [book, records, query.tag]);
  useEffect(() => {
    setQuery(route.recordPreset || {});
    setSearch(route.recordPreset?.query || '');
  }, [route.recordPreset]);
  const { category_id, categoryReport } = query;
  const matches = useMemo(() => categoryMatches(records, book?.id || '', { category_id, categoryReport }, book?.categories || []),
    [book, category_id, categoryReport, records]);
  const filtered = useMemo(() => filterRecords(records, book?.id || '', { ...query, query: search }, book?.categories || [], matches),
    [book, matches, query, records, search]);
  const allocations = categoryReport ? matches : undefined;
  const categoryTotal = useMemo(() => allocations && filtered.length ? netExpense(filtered, allocations) : undefined, [allocations, filtered]);
  const splitAmounts = useMemo(() => allocations && filtered.some(row => compareAmounts(allocations.get(row.id) ?? row.amount, row.amount) !== 0),
    [allocations, filtered]);
  const dayGroups = useMemo(() => {
    const groups = new Map<string, AccountRecord[]>();
    for (const record of filtered) {
      const day = record.date.slice(0, 10);
      const group = groups.get(day);
      if (group) group.push(record);
      else groups.set(day, [record]);
    }
    return [...groups];
  }, [filtered]);
  const clear = () => { setQuery({}); setSearch(''); };
  const hasFilters = Boolean(search || Object.entries(query).some(([key, value]) => key !== 'query' && value));
  const datesInvalid = Boolean(draftRange?.start && draftRange.end && draftRange.start > draftRange.end);
  const previewCount = useMemo(() => draftRange ? filterRecords(records, book?.id || '', {
    ...query, query: search, start: draftRange.start, end: draftRange.end,
  }, book?.categories || [], matches).length : filtered.length, [book, draftRange, filtered.length, matches, query, records, search]);
  const applyDates = () => {
    if (!draftRange || datesInvalid) return;
    setQuery(previous => ({ ...previous, start: draftRange.start, end: draftRange.end }));
    setDraftRange(null);
  };
  const [draftFilters, setDraftFilters] = useState<RecordQuery | null>(null);
  useEffect(() => {
    // A filter changed from the sticky header should show the first match.
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [query, search]);
  const criteria = draftFilters ?? query;
  const advanced = [query.account_id, query.category_id, query.tag].filter(Boolean).length;
  const filterPreview = useMemo(() => draftFilters
    ? filterRecords(records, book?.id || '', { ...draftFilters, query: search }, book?.categories || []).length
    : 0, [book, draftFilters, records, search]);

  return (
    <main className="page records-page">
      <header className="journal-tools">
        <div className="journal-top">
          <BackButton journal />
          <h1>全部流水</h1>
          {!loading && connection !== 'offline' && <span className="journal-count">{filtered.length} 笔</span>}
          <button type="button" className="journal-date" onClick={() => setDraftRange({ start: query.start, end: query.end })}
            aria-label={`选择日期范围，${rangeLabel(query)}`} aria-haspopup="dialog">
            <span>{rangeLabel(query)}</span><ChevronDown size={14} />
          </button>
        </div>
        <div className="journal-find">
          <div className="journal-input">
            <Search size={16} aria-hidden />
            <input value={search} onChange={event => setSearch(event.target.value)} placeholder="搜索名称、商家、备注或标签" aria-label="搜索明细" />
            {search && <IconButton label="清除搜索" onClick={() => setSearch('')}><X size={16} /></IconButton>}
          </div>
          <button type="button" className="journal-filter" aria-haspopup="dialog" aria-expanded={!!draftFilters}
            onClick={() => setDraftFilters(query)}>
            <SlidersHorizontal size={15} aria-hidden />筛选{advanced > 0 && ` · ${advanced}`}
          </button>
        </div>
        <div className="journal-types" role="group" aria-label="记录类型">
          {(categoryReport ? reportTypes : recordTypes).map(item => <button type="button" key={item.value} aria-pressed={(query.type || '') === item.value}
            onClick={() => setQuery(previous => ({ ...previous, type: item.value ? item.value as RecordType : undefined }))}>
            {item.label}
          </button>)}
        </div>
        {advanced > 0 && <div className="journal-active">
          <div>
            {query.account_id && <button type="button" onClick={() => setQuery({ ...query, account_id: undefined })}>
              <span>{query.account_id === 'unassigned' ? '未指定账户' : accounts.find(a => a.id === query.account_id)?.name || '历史账户'}</span><X size={13} />
            </button>}
            {query.category_id && <button type="button" onClick={() => setQuery({ ...query, category_id: undefined, categoryReport: undefined })}>
              <span>{book?.categories.find(c => c.id === query.category_id)?.name || (query.category_id === 'other' ? '其他' : '历史分类')}
                {categoryReport && (categoryReport.mode === 'primary' ? ' · 主分类' : ' · 含关联')}{categoryReport?.direct && ' · 仅本级'}</span><X size={13} />
            </button>}
            {query.tag && <button type="button" onClick={() => setQuery({ ...query, tag: undefined })}><span>#{query.tag}</span><X size={13} /></button>}
          </div>
          <button type="button" onClick={clear}>清除条件</button>
        </div>}
      </header>
      <div className="journal-content">
        {categoryReport && categoryTotal !== undefined && <div className="journal-category-total">
          <span>{categoryTotal.startsWith('-') ? '分类净退款' : '分类净支出'} <strong>{formatMoney(categoryTotal.replace(/^-/, ''), categoryReport.currency)}</strong></span>
          {splitAmounts && <HelpBubble label="分类金额说明">分类按商品拆分统计，流水显示整笔金额。</HelpBubble>}
        </div>}
        {connection === 'offline' && <InlineNotice tone="warning"><span>账目尚未加载，请检查服务器连接。</span><Button size="small" variant="ghost" onClick={() => navigate('server')}>去连接</Button></InlineNotice>}
        {dayGroups.length > 0 ? dayGroups.map(([day, items]) => <section key={day} className="journal-day">
          <div className="journal-day-heading">
            <h2><time dateTime={day}>{dateGroupLabel(day)}</time></h2>
            <DayTotals records={items} allocations={allocations} />
          </div>
          <div className="overview-list">
            {items.map(record => <RecordRow compact groupedByDate key={record.id} record={record} />)}
          </div>
        </section>) : loading ? <LoadingBlock /> : connection !== 'offline' && <div className="overview-list journal-empty">
          <EmptyState icon={<SearchX size={24} />} title={hasFilters ? '没有符合条件的流水' : '还没有入账记录'}
            action={hasFilters ? <Button size="small" variant="secondary" onClick={clear}>重置筛选</Button>
              : <Button size="small" onClick={() => navigate('home')}>去记一笔</Button>} />
        </div>}
      </div>
      <Sheet open={!!draftFilters} onClose={() => setDraftFilters(null)} title="筛选流水"
        headingAction={<>
          {!criteria.categoryReport && <HelpBubble label="分类筛选说明">筛选分类时包含关联分类和下级分类。</HelpBubble>}
          {hasFilters && <Button size="small" variant="ghost" onClick={() => { clear(); setDraftFilters(null); }}>清除全部</Button>}
        </>}
        footer={<div className="journal-actions">
          <Button variant="secondary" onClick={() => setDraftFilters({ ...criteria, account_id: undefined, category_id: undefined, categoryReport: undefined, tag: undefined })}>重置</Button>
          <Button onClick={() => { setQuery(criteria); setDraftFilters(null); }}>查看 {filterPreview} 笔</Button>
        </div>}>
        <div className="journal-fields">
          <ChoiceField label="账户" value={criteria.account_id || ''}
            onChange={value => setDraftFilters({ ...criteria, account_id: value || undefined })}
            options={[
              { value: '', label: '全部账户' },
              ...accounts.map(account => ({ value: account.id, label: account.name, icon: resolveAccountIcon(account) })),
              { value: 'unassigned', label: '未指定账户' },
            ]} />
          <ChoiceField label="分类" value={criteria.category_id || ''}
            onChange={value => setDraftFilters({ ...criteria, category_id: value || undefined,
              categoryReport: value === criteria.category_id ? criteria.categoryReport : undefined })}
            options={[
              { value: '', label: '全部分类' },
              ...categoryOptions,
              ...(!book?.categories.some(category => category.id === 'other') ? [{ value: 'other', label: '其他' }] : []),
              ...(criteria.category_id && criteria.category_id !== 'other' && !book?.categories.some(category => category.id === criteria.category_id)
                ? [{ value: criteria.category_id, label: '历史分类' }] : []),
            ]} />
          <ChoiceField label="标签" value={criteria.tag || ''}
            onChange={value => setDraftFilters({ ...criteria, tag: value || undefined })}
            options={[{ value: '', label: '全部标签' }, ...tagChoices(tagOptions)]} />
        </div>
      </Sheet>
      <Sheet open={draftRange !== null} onClose={() => setDraftRange(null)} title="选择日期范围" footer={<Button size="large" disabled={datesInvalid} onClick={applyDates}>查看 {previewCount} 笔记录</Button>}>
        <Field label="开始日期"><DatePicker clearable label="开始日期" value={draftRange?.start || ''} onChange={date => setDraftRange({ ...draftRange, start: date || undefined })} /></Field>
        <Field label="结束日期"><DatePicker clearable label="结束日期" value={draftRange?.end || ''} onChange={date => setDraftRange({ ...draftRange, end: date || undefined })} /></Field>
        {datesInvalid && <InlineNotice tone="error">开始日期不能晚于结束日期</InlineNotice>}
        <Button variant="ghost" onClick={() => setDraftRange({})}>清除日期范围</Button>
      </Sheet>
    </main>
  );
}
