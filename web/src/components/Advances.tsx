import { HelpBubble } from './HelpBubble';
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Camera, ChevronRight, ImagePlus } from 'lucide-react';
import { useApp } from '../AppContext';
import type { Account, AccountRecord, AdvanceInput, RepaymentInput } from '../types';
import { resolveAccountIcon } from '../utils/accountIcons';
import { isLoan, advanceEntry, advanceSummary, exceedsRemaining, pendingAmount, validPayment, type AdvanceEntry } from '../utils/advanceSummary';
import { formatDate, todayISO } from '../utils/date';
import { formatMoney, newId } from '../utils/money';
import { ChoiceField } from './ChoiceField';
import { categoryChoices } from '../utils/recordCategories';
import { localMinute, recordTime } from '../utils/transactionTime';
import { TransactionTimeField } from './TimePicker';
import { DatePicker } from './DatePicker';
import { ImageGrid } from './Images';
import { DiscardRecordChanges } from './RecordForm';
import { Button, Field, Segmented, Sheet } from './ui';
import '../styles/advances.css';

function display(amount: string, currency: string) {
  return currency === 'CNY' ? formatMoney(amount) : currency + ' ' + formatMoney(amount, currency, { symbol: false });
}

export function AdvanceCenter({ account, onClose }: { account: Account; onClose: () => void }) {
  const { records, book } = useApp();
  const loan = account.type === 'payable';
  const pending = loan ? '待还' : '待收';
  const paid = loan ? '已还' : '已收';
  const [settled, setSettled] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const { entries, totals } = useMemo(() => advanceSummary(records, book?.id ?? '', loan), [records, book?.id, loan]);
  const selected = entries.find(entry => entry.advance.id === selectedId);
  const visible = entries.filter(entry => entry.settled === settled && entry.advance.currency === account.currency);
  const total = totals.get(account.currency);
  const money = (amount?: string) => display(amount ?? '0', account.currency);
  if (!book) return null;
  return <>
    <Sheet open onClose={onClose} title={loan ? '借款' : '垫付'} className="advance-sheet"
      headingAction={<HelpBubble label="往来说明">{loan
        ? '借入的钱增加到账账户，同时记为欠款。借款支付只算一次消费。归还借款不重复记支出。'
        : '为别人垫付的金额计入待收资产。可分次收回到同币种账户，收回不计收入。'}</HelpBubble>}>
      <div className="advance-summary">
        <div><span>{pending}合计</span><span>累计{loan ? '归还' : '收回'}</span></div>
        <div><strong>{money(total?.remaining)}</strong><strong>{money(total?.received)}</strong></div>
      </div>
      <Segmented label="往来状态" value={settled ? 'history' : 'open'} onChange={value => setSettled(value === 'history')}
        options={[{ value: 'open', label: pending }, { value: 'history', label: '已结清' }]} />
      {!visible.length && <p className="advance-empty">{settled ? '暂无已结清记录' : '暂无' + pending + '款'}</p>}
      {visible.map(({ advance, remaining, received }) => (
        <button key={advance.id} type="button" className="advance-row" onClick={() => setSelectedId(advance.id)}>
          <span><strong>{[advance.advance_party, advance.title].filter(Boolean).join(' · ')}</strong>
            <strong>{settled ? '已结清' : pending + ' ' + money(remaining)}</strong></span>
          <span><time>{formatDate(advance.date, true)} {recordTime(advance)}</time>
            <span>{paid} {money(received)} / {money(advance.amount)}</span></span>
          <ChevronRight aria-hidden size={16} />
        </button>
      ))}
    </Sheet>
    {selected && <AdvanceDetail entry={selected} onClose={() => setSelectedId('')} />}
  </>;
}

function AdvanceDetail({ entry, onClose }: { entry: AdvanceEntry; onClose: () => void }) {
  const { accounts } = useApp();
  const { advance, remaining, repayments, received, settled } = entry;
  const loan = isLoan(advance);
  const [collecting, setCollecting] = useState(false);
  const name = (id?: string | null) => accounts.find(item => item.id === id)?.name || '未指定账户';
  return <>
    <Sheet open title={loan ? "借款详情" : "垫付详情"} onClose={onClose} className="advance-sheet"
      footer={!settled && <Button size="large" onClick={() => setCollecting(true)}>{loan ? '归还借款' : '登记收回'}</Button>}>
      <div className="advance-summary">
        <div><span>{[advance.advance_party, advance.title].filter(Boolean).join(' · ')}</span><span>{settled ? '已结清' : loan ? '待还' : '待收'}</span></div>
        <div><strong>{display(advance.amount, advance.currency)}</strong><strong>{display(remaining, advance.currency)}</strong></div>
      </div>
      <div className="advance-meta"><span>{formatDate(advance.date, true)} {recordTime(advance)}</span><span>{advance.fund_flow === 'borrow_spend' ? '借款支付' : name(loan ? advance.to_account_id : advance.account_id)}</span></div>
      {advance.note && <p>{advance.note}</p>}
      <ImageGrid images={advance.images} compact title="凭证" />
      <h3 className="advance-meta"><span>{loan ? '还款记录' : '收回记录'}</span><strong>{display(received, advance.currency)}</strong></h3>
      {!repayments.length && <p className="advance-empty">暂无记录</p>}
      {repayments.map(row => <div key={row.id} className="advance-payment">
        <div className="advance-meta"><strong>{name(loan ? row.account_id : row.to_account_id)}</strong><strong>{display(row.amount, row.currency)}</strong></div>
        <div className="advance-meta"><time>{formatDate(row.date, true)} {recordTime(row)}</time>{row.note && <span>{row.note}</span>}</div>
        <ImageGrid images={row.images} compact title="凭证" />
      </div>)}
    </Sheet>
    {collecting && <RepaymentForm advance={advance} onClose={() => setCollecting(false)} onSaved={() => setCollecting(false)} />}
  </>;
}

type Callbacks = { onClose: () => void; onSaved: () => void };

export function AdvanceForm(props: Callbacks & { original: AccountRecord }) {
  return <AdvanceEditor key={props.original?.id || 'new'} {...props} />;
}

export function RepaymentForm(props: Callbacks & { advance: AccountRecord }) {
  return <AdvanceEditor key={props.advance.id} {...props} />;
}

function AdvanceEditor({ original, advance, onClose, onSaved }: Callbacks & { original?: AccountRecord; advance?: AccountRecord }) {
  const { api, book, accounts, records, refreshBook, notify } = useApp();
  const remaining = useMemo(() => advance && advanceEntry(advance, records).remaining, [advance, records]);
  const loan = !!advance && isLoan(advance);
  const fixedCurrency = original?.currency || advance?.currency;
  const funds = accounts.filter(a => a.book_id === book?.id && (!fixedCurrency || a.currency === fixedCurrency) &&
    (loan || !advance || a.type !== 'credit'));
  const [form, setForm] = useState(() => ({
    id: newId(), account_id: original?.account_id || (funds.length === 1 ? funds[0].id : ''), title: original?.title || '', party: '',
    amount: original?.amount || remaining || '', personal_amount: '', category_id: original?.category_id || '',
    transaction_time: original ? recordTime(original) : localMinute(),
    date: original?.date ?? todayISO(), note: original?.note || '',
  }));
  const initial = useRef(form);
  const [saving, setSaving] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [images, setImages] = useState<string[]>(original?.images || []);
  const [previews, setPreviews] = useState<string[]>([]);
  useEffect(() => {
    const next = files.map(file => URL.createObjectURL(file));
    setPreviews(next);
    return () => next.forEach(url => URL.revokeObjectURL(url));
  }, [files]);
  if (!book) return null;
  const account = funds.find(a => a.id === form.account_id);
  const currency = fixedCurrency || account?.currency || book.currency;
  const pending = pendingAmount(form.amount, form.personal_amount);
  const hasShare = validPayment(form.personal_amount);
  const amountError = !advance && form.personal_amount && validPayment(form.amount) && !pending
    ? '个人承担须小于付款总额' : undefined;
  const exceeds = remaining && exceedsRemaining(form.amount, remaining);
  const update = (field: keyof typeof form, value: string) => setForm(old => ({ ...old, [field]: value }));
  const attach = (event: ChangeEvent<HTMLInputElement>) => {
    const added = Array.from(event.currentTarget.files || []);
    setFiles(old => [...old, ...added]);
    event.currentTarget.value = '';
  };
  const beforeDismiss = () => {
    if (saving) return false;
    if (JSON.stringify(form) !== JSON.stringify(initial.current) || files.length || (!original && images.length)) {
      setDiscard(true);
      return false;
    }
    return true;
  };
  const save = async () => {
    if (saving) return;
    if (!advance && !form.title.trim()) return notify('请填写垫付项目', 'error');
    if (!account) return notify(advance && !loan ? '请选择收款账户' : '请选择付款账户', 'error');
    if (!validPayment(form.amount)) return notify('请输入有效的正数金额', 'error');
    if (exceeds) return notify('金额超过剩余未结金额', 'error');
    if (!advance && !pending) return notify(amountError || '请核对个人承担金额', 'error');
    if (advance && form.date < advance.date.slice(0, 10)) return notify('日期不能早于原账目', 'error');
    setSaving(true);
    try {
      const uploaded = files.length ? (await api.upload(book.id, files)).images : [];
      const attachments = [...images, ...uploaded];
      if (uploaded.length) { setImages(attachments); setFiles([]); }
      const common: RepaymentInput = { id: form.id, account_id: account.id, date: form.date,
        transaction_time: form.transaction_time || null,
        amount: form.amount, note: original?.note ?? form.note.trim(), images: attachments };
      if (advance) {
        await api.repayAdvance(book.id, advance.id, common);
      } else {
        const input: AdvanceInput = { ...common, record_id: original?.id, title: form.title.trim(), party: form.party.trim(),
          personal_amount: form.personal_amount || '0', category_id: hasShare ? form.category_id || null : null };
        await api.createAdvance(book.id, input);
      }
      await refreshBook();
      notify(advance ? loan ? '已还款' : '已登记收回' : '已转为垫付', 'success');
      onSaved();
    } catch (error) {
      notify(error instanceof Error ? error.message : '保存失败，请重试', 'error');
    } finally {
      setSaving(false);
    }
  };
  const accountLabel = advance && !loan ? '收款账户' : '付款账户';
  const dateLabel = advance && !loan ? '收款日期' : '付款日期';
  return <>
    <Sheet open title={advance ? loan ? '归还借款' : '登记收回' : '转为垫付'} className="entry-sheet advance-sheet"
      onClose={onClose} beforeDismiss={beforeDismiss} dismissDisabled={saving}
      footer={<Button size="large" loading={saving} onClick={save}>{advance ? loan ? '确认还款' : '确认收回' : '确认转换'}</Button>}>
      <fieldset className="entry-fieldset" disabled={saving}>
        {advance ? <div className="advance-amount"><span>{[advance.advance_party, advance.title].filter(Boolean).join(' · ')}</span>
          <strong>{loan ? '待还' : '待收'} {display(remaining!, currency)}</strong></div> :
          <div className="advance-pair">
            <Field label="垫付对象"><input placeholder="选填" value={form.party} onChange={e => update('party', e.target.value)} /></Field>
            <Field label="垫付项目"><input placeholder="项目名称" value={form.title} onChange={e => update('title', e.target.value)} /></Field>
          </div>}
        <div className={advance ? '' : 'advance-pair'}>
          <Field label={advance ? loan ? '还款金额' : '收回金额' : '付款总额'} error={exceeds ? '超过未结金额' : undefined}>
            <input inputMode="decimal" value={form.amount} readOnly={Boolean(original)} placeholder="0.00" onChange={e => update('amount', e.target.value.replace('。', '.'))} />
          </Field>
          {!advance && <Field label="个人承担" error={amountError}>
            <input inputMode="decimal" value={form.personal_amount} placeholder="0.00" onChange={e => update('personal_amount', e.target.value.replace('。', '.'))} />
          </Field>}
        </div>
        {!advance && <div className="advance-amount" aria-live="polite">
          <span>实际待收</span><strong>{pending ? display(pending, currency) : '—'}</strong>
        </div>}
        {hasShare && <Field label="个人支出分类">
          <ChoiceField label="个人支出分类" value={form.category_id} onChange={id => update('category_id', id)}
            options={[{ value: '', label: '未分类' }, ...categoryChoices(book.categories)]} />
        </Field>}
        <div>
          <Field label={accountLabel} error={original?.account_id && !account ? '原账户不可用' : funds.length ? undefined : '暂无可用账户'}>
            {original?.account_id ? <input readOnly value={account?.name || '—'} /> :
              <ChoiceField label={accountLabel} value={form.account_id} onChange={id => update('account_id', id)}
              disabled={!funds.length} options={[{ value: '', label: '请选择', disabled: true }, ...funds.map(a => ({
                value: a.id, label: a.currency === 'CNY' ? a.name : a.name + ' · ' + a.currency, icon: resolveAccountIcon(a),
              }))]} />}
          </Field>
        </div>
        <div className="advance-pair">
          <Field label={dateLabel}>{original ? <input readOnly value={form.date.slice(0, 10)} /> :
            <DatePicker label={dateLabel} value={form.date} onChange={date => update('date', date)} />}</Field>
          <Field label="时间">{original ? <input readOnly value={form.transaction_time || '未指定'} /> :
            <TransactionTimeField value={form.transaction_time} onChange={time => update('transaction_time', time || '')} />}</Field>
        </div>
        {(!original || form.note) && <Field label="备注"><input value={form.note} readOnly={!!original} placeholder="选填"
          onChange={e => update('note', e.target.value)} /></Field>}
        <div className="entry-attachments">
          {!original && <div className="entry-attachment-actions">
            <span>凭证图片</span>
            <label className="entry-file-button"><ImagePlus size={18} />相册
              <input type="file" aria-label="添加凭证图片" accept="image/*" multiple onChange={attach} /></label>
            <label className="entry-file-button"><Camera size={18} />拍照
              <input type="file" aria-label="拍摄凭证" accept="image/*" capture="environment" onChange={attach} /></label>
          </div>}
          <ImageGrid images={[...images, ...previews]} compact title="凭证" onRemove={original ? undefined : index => {
            if (index < images.length) setImages(old => old.filter((_, i) => i !== index));
            else setFiles(old => old.filter((_, i) => i !== index - images.length));
          }} />
        </div>
      </fieldset>
    </Sheet>
    <DiscardRecordChanges open={discard} onContinue={() => setDiscard(false)} onDiscard={onClose} />
  </>;
}
