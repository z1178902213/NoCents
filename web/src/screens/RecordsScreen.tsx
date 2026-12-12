import { ChoiceField } from '../components/ChoiceField';
import { DatePicker } from '../components/DatePicker';
import { resolveAccountIcon } from '../utils/accountIcons';
import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, Search, SearchX, X } from 'lucide-react';
import { useApp } from '../AppContext';
import { RecordRow } from '../components/Records';
import { Button, EmptyState, Field, IconButton, InlineNotice, LoadingBlock, Sheet } from '../components/ui';
import { dateGroupLabel, formatDate, type DateRange } from '../utils/date';
import { filterRecords } from '../utils/records';
import type { AccountRecord, RecordQuery, RecordType } from '../types';

const recordTypes = [{ value: '', label: '全部' }, { value: 'expense', label: '支出' }, { value: 'income', label: '收入' }, { value: 'transfer', label: '转账/还款' }, { value: 'refund', label: '退款' }];

function rangeLabel({ start, end }: DateRange) {
  const label = (date: string) => formatDate(date, date.slice(0, 4) !== String(new Date().getFullYear()));
  if (start && end) return start === end ? label(start) : `${label(start)} 至 ${label(end)}`;
  if (start) return `${label(start)}起`;
  if (end) return `截至${label(end)}`;
  return '全部日期';
}

export function RecordsScreen() {
  const { book, records, accounts, route, navigate, goBack, connection, loading } = useApp();
  const [query, setQuery] = useState<RecordQuery>(route.recordPreset || {});
  const [search, setSearch] = useState(route.recordPreset?.query || '');
  const [draftRange, setDraftRange] = useState<DateRange | null>(null);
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
  const filtered = useMemo(() => filterRecords(records, book?.id || '', { ...query, query: search }, book?.categories || []), [book, query, records, search]);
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
  }, book?.categories || []).length : filtered.length, [book, draftRange, filtered.length, query, records, search]);
  const applyDates = () => {
    if (!draftRange || datesInvalid) return;
    setQuery(previous => ({ ...previous, start: draftRange.start, end: draftRange.end }));
    setDraftRange(null);
  };
  return (
    <main className="page records-page ro-records-page ledger-search">
      <header className="ro-toolbar">
        <button type="button" className="ro-toolbar-back" onClick={goBack}><ChevronLeft size={18} />返回</button>
        <h1>全部账单流水</h1>
        <button type="button" className="ro-toolbar-action" disabled={!hasFilters} onClick={clear}>清除条件</button>
      </header>
      <section className="ro-search-panel" aria-label="流水筛选">
        <label className="ro-search-input">
          <Search size={17} aria-hidden />
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="名称、商家、备注或标签" aria-label="搜索明细" />
          {search && <IconButton label="清除搜索" onClick={() => setSearch('')}><X size={16} /></IconButton>}
        </label>
        <div className="ro-type-filters" role="group" aria-label="记录类型">{recordTypes.map(item => <button type="button" key={item.value} aria-pressed={(query.type || '') === item.value} className={(query.type || '') === item.value ? 'selected' : ''} onClick={() => setQuery(previous => ({ ...previous, type: item.value ? item.value as RecordType : undefined }))}>{item.label}</button>)}</div>
        <div className="ro-inline-filters">
          <ChoiceField label="账户" value={query.account_id || ''}
            onChange={value => setQuery(previous => ({ ...previous, account_id: value || undefined }))}
            options={[
              { value: '', label: '全部账户' },
              ...accounts.map(account => ({ value: account.id, label: account.name, icon: resolveAccountIcon(account) })),
              { value: 'unassigned', label: '未指定账户' },
            ]} />
          <ChoiceField label="分类" value={query.category_id || ''}
            onChange={value => setQuery(previous => ({ ...previous, category_id: value || undefined }))}
            options={[
              { value: '', label: '全部分类' },
              ...(book?.categories || []).map(category => ({ value: category.id, label: category.name })),
              ...(!book?.categories.some(category => category.id === 'other') ? [{ value: 'other', label: '其他' }] : []),
              ...(query.category_id && query.category_id !== 'other' && !book?.categories.some(category => category.id === query.category_id)
                ? [{ value: query.category_id, label: '历史分类' }] : []),
            ]} />
          <ChoiceField label="标签" value={query.tag || ''}
            onChange={value => setQuery(previous => ({ ...previous, tag: value || undefined }))}
            options={[{ value: '', label: '全部标签' }, ...tagOptions.map(tag => ({ value: tag, label: tag }))]} />
        </div>
      </section>
      <div className="ro-records-content">
        <div className="ro-search-range"><span>{loading || connection === 'offline' ? '账单流水' : `${filtered.length} 笔记录`}</span><button type="button" onClick={() => setDraftRange({ start: query.start, end: query.end })}><CalendarDays size={15} />{rangeLabel(query)}</button></div>
        {connection === 'offline' && <InlineNotice tone="warning"><span>账目尚未加载，请检查服务器连接。</span><Button size="small" variant="ghost" onClick={() => navigate('server')}>去连接</Button></InlineNotice>}
        {dayGroups.length > 0 ? <div className="ledger-day-list">{dayGroups.map(([day, items]) => <section key={day} className="ro-card ro-records-list ledger-day">
          <h2><time dateTime={day}>{dateGroupLabel(day)}</time></h2>
          {items.map(record => <RecordRow compact groupedByDate key={record.id} record={record} />)}
        </section>)}</div> : loading ? <LoadingBlock /> : connection !== 'offline' && <div className="ro-card"><EmptyState icon={<SearchX size={24} />} title={records.length ? '暂无符合筛选条件的流水' : '还没有入账记录'} action={records.length ? <Button size="small" variant="secondary" onClick={clear}>重置筛选</Button> : <Button size="small" onClick={() => navigate('home')}>去记一笔</Button>} /></div>}
      </div>
      <Sheet open={draftRange !== null} onClose={() => setDraftRange(null)} title="选择日期范围" footer={<Button size="large" disabled={datesInvalid} onClick={applyDates}>查看 {previewCount} 笔记录</Button>}>
        <Field label="开始日期"><DatePicker clearable label="开始日期" value={draftRange?.start || ''} onChange={date => setDraftRange({ ...draftRange, start: date || undefined })} /></Field>
        <Field label="结束日期"><DatePicker clearable label="结束日期" value={draftRange?.end || ''} onChange={date => setDraftRange({ ...draftRange, end: date || undefined })} /></Field>
        {datesInvalid && <InlineNotice tone="error">开始日期不能晚于结束日期</InlineNotice>}
        <Button variant="ghost" onClick={() => setDraftRange({})}>清除日期范围</Button>
      </Sheet>
    </main>
  );
}
