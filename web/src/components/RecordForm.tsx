import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Camera, ChevronDown, ImagePlus } from 'lucide-react';
import { useApp } from '../AppContext';
import type { AccountRecord, Candidate, RecordInput, RecordType } from '../types';
import { todayISO } from '../utils/date';
import { amountInput, isPositiveAmount, newId } from '../utils/money';
import { changeRecordAmount, normalizeRecordInput } from '../utils/recordForm';
import { ImageGrid } from './Images';
import { Button, Field, Segmented, Sheet } from './ui';

export function emptyRecord(currency = 'CNY', type: RecordType = 'expense'): RecordInput {
  return {
    id: newId(),
    type,
    title: type === 'transfer' ? '账户转账' : type === 'refund' ? '退款' : '',
    amount: '',
    currency,
    date: todayISO(),
    account_id: null,
    to_account_id: null,
    to_amount: null,
    category_id: null,
    tags: [],
    items: [],
    images: [],
    merchant: '',
    note: '',
    refund_of: null,
    source_id: null,
  };
}

export function RecordFields({ value, onChange, attachments, invalidField }: { value: RecordInput; onChange: (value: RecordInput) => void; attachments?: ReactNode; invalidField?: keyof RecordInput }) {
  const { book, accounts } = useApp();
  const [more, setMore] = useState(Boolean(value.merchant || value.note));
  const [splitNotice, setSplitNotice] = useState(false);
  useEffect(() => setSplitNotice(false), [value.id]);
  const update = <K extends keyof RecordInput>(key: K, next: RecordInput[K]) => onChange({ ...value, [key]: next });
  const toggleTag = (tag: string) => {
    update('tags', value.tags.includes(tag) ? value.tags.filter((item) => item !== tag) : [...value.tags, tag]);
  };
  const isTransfer = value.type === 'transfer';
  const fromAccount = accounts.find((item) => item.id === value.account_id);
  const toAccount = accounts.find((item) => item.id === value.to_account_id);
  const crossCurrency = isTransfer && toAccount && toAccount.currency !== value.currency;
  const currencies = [...new Set(['CNY', value.currency, ...accounts.map(account => account.currency)])];
  const changeSource = (id: string) => {
    const account = accounts.find(item => item.id === id);
    onChange({
      ...value, account_id: account?.id || null, currency: account?.currency || value.currency,
      to_account_id: id && id === value.to_account_id ? null : value.to_account_id,
      to_amount: null,
    });
  };
  const changeCurrency = (currency: string) => onChange({
    ...value, currency, account_id: fromAccount?.currency === currency ? fromAccount.id : null, to_amount: null,
  });
  return (
    <div className="record-fields entry-fields">
      <Segmented
        label="记录类型"
        value={value.type}
        onChange={(type) => onChange({ ...value, type, title: type === 'transfer' && !value.title ? '账户转账' : value.title,
          ...(type !== 'transfer' ? { to_account_id: null, to_amount: null } : {}) })}
        options={[
          { value: 'expense', label: '支出' },
          { value: 'income', label: '收入' },
          { value: 'refund', label: '退款' },
          { value: 'transfer', label: '转账' },
        ]}
      />
      <div className={`entry-amount${currencies.length === 1 ? ' entry-amount-single' : ''}`}>
        <Field label="金额" error={value.amount && !isPositiveAmount(value.amount) ? '请输入大于零的金额' : undefined}>
          <div className="amount-input-wrap">
            <span>{value.currency === 'CNY' ? '¥' : value.currency}</span>
            <input name="amount" aria-invalid={invalidField === 'amount' || undefined} className="amount-input" inputMode="decimal" value={value.amount} onChange={(event) => {
              const result = changeRecordAmount(value, amountInput(event.target.value));
              if (result.splitsCanceled) setSplitNotice(true);
              onChange(isTransfer && result.record.amount !== value.amount ? { ...result.record, to_amount: null } : result.record);
            }} placeholder="0.00" />
          </div>
          {splitNotice && <span className="field-hint" role="status">金额已修改，商品拆分已取消</span>}
        </Field>
        {currencies.length > 1 && <Field label="币种">
          <select name="currency" aria-invalid={invalidField === 'currency' || undefined} value={value.currency} onChange={(event) => changeCurrency(event.target.value)}>
            {currencies.map((currency) => <option key={currency} value={currency}>{currency === 'CNY' ? '人民币' : currency}</option>)}
          </select>
        </Field>}
      </div>
      <Field label="名称">
        <input name="title" aria-invalid={invalidField === 'title' || undefined} value={value.title} onChange={(event) => update('title', event.target.value)} placeholder={isTransfer ? '账户转账' : '例如：午餐、地铁充值'} autoComplete="off" />
      </Field>
      {attachments}
      <div className={isTransfer ? '' : 'entry-date-account'}>
        <Field label="日期">
          <input type="date" value={value.date.slice(0, 10)} onChange={(event) => update('date', event.target.value)} />
        </Field>
        <div className={isTransfer ? 'field-row' : ''}>
          <Field label={isTransfer ? '转出账户' : '账户'} error={fromAccount && fromAccount.currency !== value.currency ? '账户与金额币种不同，请重新选择' : undefined}>
            <select name="account_id" aria-invalid={invalidField === 'account_id' || undefined} value={value.account_id || ''} onChange={(event) => changeSource(event.target.value)}>
              <option value="">{isTransfer ? '选择转出账户' : '未指定'}</option>
              {value.account_id && !fromAccount && <option value={value.account_id} disabled>原账户不可用</option>}
              {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}{account.currency !== 'CNY' ? ` · ${account.currency}` : ''}</option>)}
            </select>
          </Field>
          {isTransfer && (
            <Field label="转入账户">
              <select name="to_account_id" aria-invalid={invalidField === 'to_account_id' || undefined} value={value.to_account_id || ''} onChange={(event) => onChange({ ...value, to_account_id: event.target.value || null, to_amount: null })}>
                <option value="">选择转入账户</option>
                {value.to_account_id && !toAccount && <option value={value.to_account_id} disabled>原账户不可用</option>}
                {accounts.filter((account) => account.id !== value.account_id).map((account) => <option key={account.id} value={account.id}>{account.name}{account.currency !== 'CNY' ? ` · ${account.currency}` : ''}</option>)}
              </select>
            </Field>
          )}
        </div>
      </div>
      {crossCurrency && (
        <Field label={`实际转入金额（${toAccount.currency === 'CNY' ? '人民币' : toAccount.currency}）`}>
          <input name="to_amount" aria-invalid={invalidField === 'to_amount' || undefined} inputMode="decimal" value={value.to_amount || ''} onChange={(event) => update('to_amount', amountInput(event.target.value))} placeholder="填写实际到账金额" />
        </Field>
      )}
      {!isTransfer && (
        <Field label="主分类">
          <select value={value.category_id || ''} onChange={(event) => update('category_id', event.target.value || null)}>
            <option value="">未分类</option>
            {book?.categories.map((category) => {
              const parent = book.categories.find((item) => item.id === category.parent_id);
              return <option key={category.id} value={category.id}>{parent ? `${parent.name} / ` : ''}{category.name}</option>;
            })}
          </select>
        </Field>
      )}
      <button className="text-button more-fields-button" aria-expanded={more} type="button" onClick={() => setMore((value) => !value)}>
        {isTransfer ? '商家与备注' : '标签、商家与备注'} <ChevronDown size={18} className={more ? 'rotate' : ''} />
      </button>
      {more && (
        <div className="more-fields">
          {!isTransfer && Boolean(book?.tags.length) && (
            <div className="field">
              <span className="field-label">标签</span>
              <div className="tag-picker">
                {book?.tags.map((tag) => (
                  <button key={tag} type="button" className={value.tags.includes(tag) ? 'selected' : ''} aria-pressed={value.tags.includes(tag)} onClick={() => toggleTag(tag)}>{tag}</button>
                ))}
              </div>
            </div>
          )}

          <Field label="商家"><input value={value.merchant || ''} onChange={(event) => update('merchant', event.target.value)} /></Field>
          <Field label="备注"><textarea rows={3} value={value.note || ''} onChange={(event) => update('note', event.target.value)} /></Field>
        </div>
      )}
    </div>
  );
}

interface RecordFormProps {
  open: boolean;
  onClose: () => void;
  initial?: AccountRecord | Candidate | null;
  defaultType?: RecordType;
  preset?: Partial<RecordInput>;
  initialFiles?: File[];
  onSaved?: (record: AccountRecord) => void;
}

export function RecordFormSheet(props: RecordFormProps) {
  const { book } = useApp();
  if (!props.open || !book) return null;
  return <RecordEditor key={book.id + (props.initial?.id || '')} {...props} />;
}

export function DiscardRecordChanges({ open, onContinue, onDiscard }: { open: boolean; onContinue: () => void; onDiscard: () => void }) {
  return <Sheet className="draft-discard-sheet" open={open} onClose={onContinue} title="放弃未保存的修改？"
    footer={<div className="draft-exit-actions"><Button variant="secondary" onClick={onDiscard}>放弃修改</Button><Button onClick={onContinue}>继续编辑</Button></div>}>
    {null}
  </Sheet>;
}

function RecordEditor({ onClose, initial, defaultType = 'expense', preset, initialFiles, onSaved }: RecordFormProps) {
  const { api, book, accounts, records, refreshBook, notify } = useApp();
  const [form, setForm] = useState<RecordInput>(() => initial
    ? { ...initial, tags: [...initial.tags], images: [...initial.images] }
    : { ...emptyRecord(book?.currency, defaultType), ...preset });
  const [files, setFiles] = useState<File[]>(() => initialFiles || []);
  const original = useRef({ form, files });
  const [discardOpen, setDiscardOpen] = useState(false);
  const [previews, setPreviews] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const fields = useRef<HTMLFieldSetElement>(null);
  const [invalidField, setInvalidField] = useState<keyof RecordInput>();
  useEffect(() => {
    const next = files.map(file => URL.createObjectURL(file));
    setPreviews(next);
    return () => next.forEach(url => URL.revokeObjectURL(url));
  }, [files]);
  if (!book) return null;
  const isTransfer = form.type === 'transfer';
  const beforeDismiss = () => {
    if (saving) return false;
    const changed = JSON.stringify(form) !== JSON.stringify(original.current.form)
      || files.length !== original.current.files.length
      || files.some((file, index) => file !== original.current.files[index]);
    if (changed) { setDiscardOpen(true); return false; }
    return true;
  };
  const showError = (message: string, field?: keyof RecordInput) => {
    setInvalidField(field);
    notify(message, 'error');
    const control = field && fields.current?.elements.namedItem(field);
    if (control instanceof HTMLElement) {
      control.focus({ preventScroll: true });
      control.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
  };
  const save = async () => {
    if (!form.title.trim()) return showError('请填写名称', 'title');
    if (!isPositiveAmount(form.amount)) return showError('请填写大于零的金额', 'amount');
    const sourceAccount = accounts.find((account) => account.id === form.account_id);
    const targetAccount = accounts.find((account) => account.id === form.to_account_id);
    if (form.account_id && !sourceAccount) return showError('原账户不可用，请重新选择账户', 'account_id');
    if (sourceAccount && sourceAccount.currency !== form.currency) return showError('账户与金额币种不同，请重新选择', 'account_id');
    if (isTransfer && (!sourceAccount || !targetAccount || sourceAccount.id === targetAccount.id)) return showError('转账需要两个不同账户', !sourceAccount ? 'account_id' : 'to_account_id');
    const crossCurrency = isTransfer && targetAccount?.currency !== form.currency;
    if (crossCurrency && !isPositiveAmount(form.to_amount)) {
      return showError('跨币种转账请填写实际转入金额', 'to_amount');
    }
    const originalExpense = form.type === 'refund' && form.refund_of && records.find(record => record.id === form.refund_of);
    if (originalExpense && originalExpense.currency !== form.currency) return showError(`关联退款须使用原支出的币种 ${originalExpense.currency === 'CNY' ? '人民币' : originalExpense.currency}`, 'currency');
    setSaving(true);
    try {
      const uploaded = files.length ? (await api.upload(book.id, files)).images : [];
      if (uploaded.length) {
        setForm(previous => ({ ...previous, images: [...previous.images, ...uploaded] }));
        setFiles([]);
      }
      const payload = normalizeRecordInput({
        ...form,
        to_amount: isTransfer && !crossCurrency ? form.amount : form.to_amount,
        id: form.id || newId(),
        title: form.title.trim(),
        images: [...form.images, ...uploaded],
      }, initial).record;
      const saved = initial && 'book_id' in initial
        ? await api.updateRecord(book.id, initial.id, payload)
        : await api.createRecord(book.id, payload);
      notify(initial ? '记录已保存' : '已记录', 'success');
      await refreshBook();
      onSaved?.(saved);
      onClose();
    } catch (reason) {
      showError(reason instanceof Error ? reason.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };
  return (
    <><Sheet
      open
      className="entry-sheet"
      dismissDisabled={saving}
      onClose={onClose}
      beforeDismiss={beforeDismiss}
      title={initial ? '编辑记录' : isTransfer ? '转账与还款' : '手工记账'}
      wide
      footer={<Button size="large" loading={saving} onClick={save}>{initial ? '保存修改' : '保存记录'}</Button>}
    >
      <fieldset ref={fields} className="entry-fieldset" disabled={saving}>
        <RecordFields value={form} invalidField={invalidField} onChange={next => {
          if (invalidField && next[invalidField] !== form[invalidField]) setInvalidField(undefined);
          setForm(next);
        }} attachments={
          <div className="entry-attachments">
            <div className="entry-attachment-actions">
              <span>凭证图片{form.images.length + files.length > 0 && <small> {form.images.length + files.length}</small>}</span>
              <label className="entry-file-button">
                <ImagePlus size={18} /> 相册
                <input type="file" aria-label="添加凭证图片" accept="image/*" multiple onChange={event => {
                  const added = Array.from(event.currentTarget.files || []);
                  setFiles(previous => [...previous, ...added]);
                  event.currentTarget.value = '';
                }} />
              </label>
              <label className="entry-file-button">
                <Camera size={18} /> 拍照
                <input type="file" aria-label="拍摄凭证" accept="image/*" capture="environment" onChange={event => {
                  const added = Array.from(event.currentTarget.files || []);
                  setFiles(previous => [...previous, ...added]);
                  event.currentTarget.value = '';
                }} />
              </label>
            </div>
            <ImageGrid images={[...form.images, ...previews]} compact title="凭证" onRemove={index => {
              if (index < form.images.length) setForm(previous => ({ ...previous, images: previous.images.filter((_, i) => i !== index) }));
              else setFiles(previous => previous.filter((_, i) => i !== index - form.images.length));
            }} />
          </div>
        } />
      </fieldset>
    </Sheet>
    <DiscardRecordChanges open={discardOpen} onContinue={() => setDiscardOpen(false)} onDiscard={onClose} /></>
  );
}
