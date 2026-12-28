import { FundSwitch } from './FundSwitch';
import { ReceiptItemsEditor } from './ReceiptItems';
import { isFoodCategory } from '../utils/achievements';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Camera, ChevronDown, ImagePlus, Plus, X } from 'lucide-react';
import { useApp } from '../AppContext';
import type { AccountRecord, Candidate, RecordInput, RecordType } from '../types';
import { resolveAccountIcon } from '../utils/accountIcons';
import { todayISO } from '../utils/date';
import { cameraReceipt } from '../utils/receiptDates';
import { amountInput, isPositiveAmount, newId } from '../utils/money';
import { changeRecordAmount, flowTitle, normalizeRecordInput } from '../utils/recordForm';
import { ChoiceField, ChoiceSheet } from './ChoiceField';
import { RecordCategoryFields } from './RecordCategoryFields';
import { tagChoices } from '../utils/taxonomyTree';
import { localMinute, recordTime } from '../utils/transactionTime';
import { TransactionTimeField } from './TimePicker';
import { DatePicker } from './DatePicker';
import { ImageGrid } from './Images';
import { Button, Field, Segmented, Sheet } from './ui';

export function emptyRecord(currency = 'CNY', type: RecordType = 'expense'): RecordInput {
  return {
    id: newId(),
    type,
    title: type === 'transfer' ? '账户转账' : type === 'refund' ? '退款' : '',
    amount: '',
    currency,
    date: todayISO(), transaction_time: localMinute(),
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

function RecordTags({ presets, selected, onChange }: {
  presets: string[]; selected: string[]; onChange: (tags: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const tags = useMemo(() => [...new Set(selected)], [selected]);
  // A saved record can still contain a tag removed from the book's presets.
  const options = useMemo(() => tagChoices([...new Set([...presets, ...tags])]), [tags, presets]);
  if (!options.length) return null;
  return <div className="field">
    <div className="entry-category-heading">
      <span className="field-label">标签</span>
      <button type="button" className="text-button" name="tags" aria-haspopup="dialog"
        aria-expanded={open} onClick={() => setOpen(true)}>
        <Plus size={16} aria-hidden />选择标签
      </button>
    </div>
    {tags.length > 0 && <div className="entry-related-categories" role="group" aria-label="已选标签">
      {tags.map(tag => <button key={tag} type="button" aria-label={`移除标签 ${tag}`}
        onClick={() => onChange(tags.filter(item => item !== tag))}>
        <span>{tag}</span><X size={15} aria-hidden />
      </button>)}
    </div>}
    {open && <ChoiceSheet multiple label="标签" options={options} value={tags} onClose={() => setOpen(false)}
      onChange={next => {
        if (next.length !== tags.length || next.some(tag => !tags.includes(tag))) onChange(next);
      }} />}
  </div>;
}

export function RecordFields({ value, onChange, onDateSelected, onTimeSelected, attachments, invalidField, allowFlow = true, receipt = false }: {
  receipt?: boolean;
  allowFlow?: boolean; value: RecordInput; onChange: (value: RecordInput) => void;
  onDateSelected?: () => void; onTimeSelected?: () => void; attachments?: ReactNode; invalidField?: keyof RecordInput;
}) {
  const { book, accounts, notify } = useApp();
  const [more, setMore] = useState(Boolean(value.merchant || value.note || value.tags.length));
  const [hasEstimate] = useState(Boolean(value.meal_kcal));
  const update = <K extends keyof RecordInput>(key: K, next: RecordInput[K]) => onChange({ ...value, [key]: next });
  const isTransfer = value.type === 'transfer';
  const fromAccount = accounts.find((item) => item.id === value.account_id);
  const toAccount = accounts.find((item) => item.id === value.to_account_id);
  const crossCurrency = isTransfer && toAccount && toAccount.currency !== value.currency;
  const currencies = [...new Set(['CNY', value.currency, ...accounts.map(account => account.currency)])];
  const sourceLabel = isTransfer ? '转出账户' : value.fund_flow === 'advance' ? '付款账户' : value.fund_flow === 'borrow' ? '到账账户' : '账户';
  const borrowed = value.fund_flow === 'borrow_spend';
  const accountOptions = useMemo(() => accounts.map(account => ({
    value: account.id,
    label: account.currency === 'CNY' ? account.name : `${account.name} · ${account.currency}`,
    icon: resolveAccountIcon(account),
  })), [accounts]);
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
        onChange={(type) => onChange({ ...value, type, fund_flow: undefined, advance_party: undefined, title: type === 'transfer' && !value.title ? '账户转账' : value.title,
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
              const amount = amountInput(event.target.value);
              if (receipt) {
                onChange({ ...value, amount, ...(isTransfer && amount !== value.amount ? { to_amount: null } : {}) });
                return;
              }
              const result = changeRecordAmount(value, amount);
              if (result.splitsCanceled) notify('商品拆分已取消');
              onChange(isTransfer && result.record.amount !== value.amount ? { ...result.record, to_amount: null } : result.record);
            }} placeholder="0.00" />
          </div>
        </Field>
        {currencies.length > 1 && <Field label="币种">
          <ChoiceField label="币种" name="currency" invalid={invalidField === 'currency'}
            value={value.currency} onChange={changeCurrency}
            options={currencies.map(currency => ({ value: currency, label: currency === 'CNY' ? '人民币' : currency }))}
          />
        </Field>}
      </div>
      {receipt && <ReceiptItemsEditor value={value} onChange={onChange} />}
      {allowFlow && <FundSwitch value={value} change={onChange} />}
      <Field label="名称">
        <input name="title" placeholder={value.fund_flow ? flowTitle({ ...value, title: '' }) : undefined} aria-invalid={invalidField === 'title' || undefined} value={value.title} onChange={(event) => update('title', event.target.value)} autoComplete="off" />
      </Field>
      {attachments}
      <div className="entry-date-account">
        <Field label="日期">
          <DatePicker label="日期" value={value.date.slice(0, 10)} onChange={date => {
            onDateSelected?.();
            onChange({ ...value, date, transaction_time: recordTime(value) || null });
          }} />
        </Field>
        <Field label="时间">
          <TransactionTimeField value={recordTime(value)} onChange={time => {
            onTimeSelected?.();
            onChange({ ...value, date: value.date.slice(0, 10), transaction_time: time });
          }} />
        </Field>
      </div>
      {!borrowed && <div className={isTransfer ? 'field-row' : ''}>
          <Field label={sourceLabel} error={fromAccount && fromAccount.currency !== value.currency ? '账户与金额币种不同，请重新选择' : undefined}>
            <ChoiceField label={sourceLabel} name="account_id" invalid={invalidField === 'account_id'}
              value={value.account_id || ''} onChange={changeSource}
              options={[
                { value: '', label: isTransfer ? '选择转出账户' : '未指定' },
                ...(value.account_id && !fromAccount ? [{ value: value.account_id, label: '原账户不可用', disabled: true }] : []),
                ...accountOptions,
              ]}
            />
          </Field>
          {isTransfer && (
            <Field label="转入账户">
              <ChoiceField label="转入账户" name="to_account_id" invalid={invalidField === 'to_account_id'}
                value={value.to_account_id || ''} onChange={id => onChange({ ...value, to_account_id: id || null, to_amount: null })}
                options={[
                  { value: '', label: '选择转入账户' },
                  ...(value.to_account_id && !toAccount ? [{ value: value.to_account_id, label: '原账户不可用', disabled: true }] : []),
                  ...accountOptions.filter(option => option.value !== value.account_id),
                ]}
              />
            </Field>
          )}
      </div>}
      {crossCurrency && (
        <Field label={`实际转入金额（${toAccount.currency === 'CNY' ? '人民币' : toAccount.currency}）`}>
          <input name="to_amount" aria-invalid={invalidField === 'to_amount' || undefined} inputMode="decimal" value={value.to_amount || ''} onChange={(event) => update('to_amount', amountInput(event.target.value))} placeholder="0.00" />
        </Field>
      )}
      {!isTransfer && value.fund_flow !== 'advance' && value.fund_flow !== 'borrow' && (
        <RecordCategoryFields categories={book?.categories ?? []} value={value} onChange={onChange}
          invalid={invalidField === 'category_id'} />
      )}
      {value.type === 'expense' && value.fund_flow !== 'advance' && (hasEstimate || more || (book && isFoodCategory(book, value.category_id))) &&
        <Field label="估算热量（千卡）">
          <input value={value.meal_kcal ?? ''} inputMode="numeric" placeholder="未估算" maxLength={5}
            onChange={e => {
              const digits = e.target.value.replace(/\D/g, '');
              if (!digits) update('meal_kcal', null);
              else if (Number(digits) > 0 && Number(digits) <= 10000) update('meal_kcal', Number(digits));
              else notify('热量可填 1 至 10000 千卡', 'error');
            }} />
        </Field>}
      <button className="text-button more-fields-button" aria-expanded={more} type="button" onClick={() => setMore((value) => !value)}>
        {isTransfer ? '商家与备注' : '标签、商家与备注'} <ChevronDown size={18} className={more ? 'rotate' : ''} />
      </button>
      {more && (
        <div className="more-fields">
          {!isTransfer && <RecordTags presets={book?.tags ?? []} selected={value.tags} onChange={tags => update('tags', tags)} />}

          <Field label="商家"><input value={value.merchant || ''} onChange={(event) => update('merchant', event.target.value)} /></Field>
          <Field label="备注"><textarea rows={3} value={value.note || ''} onChange={(event) => update('note', event.target.value)} /></Field>
        </div>
      )}
    </div>
  );
}

interface RecordFormProps {
  payment?: { heading: string; sample: boolean; notice?: string };
  open: boolean;
  onClose: () => void;
  initial?: AccountRecord | Candidate | null;
  defaultType?: RecordType;
  preset?: Partial<RecordInput>;
  initialFiles?: File[];
  allowCameraRecognition?: boolean;
  onSaved?: (record: AccountRecord, keptInitialImages: boolean) => void;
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

function RecordEditor({ onClose, initial, defaultType = 'expense', preset, initialFiles, onSaved, allowCameraRecognition, payment }: RecordFormProps) {
  const { api, book, accounts, records, refreshBook, notify, startRecognition } = useApp();
  const [form, setForm] = useState<RecordInput>(() => initial
    ? { ...initial, tags: [...initial.tags], images: [...initial.images] }
    : { ...emptyRecord(book?.currency, defaultType), ...preset });
  const [files, setFiles] = useState<File[]>(() => initialFiles || []);
  const original = useRef({ form, files });
  const uploadedFiles = useRef(new Map<File, string>());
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
    if (payment?.sample) return onClose();
    if (form.fund_flow && form.fund_flow !== 'borrow_spend' && !form.account_id)
      return showError(form.fund_flow === 'advance' ? '请选择付款账户' : '请选择到账账户', 'account_id');
    if (!flowTitle(form)) return showError('请填写名称', 'title');
    if (!isPositiveAmount(form.amount)) return showError('请填写大于零的金额', 'amount');
    const sourceAccount = form.fund_flow === 'borrow_spend' ? undefined : accounts.find((account) => account.id === form.account_id);
    const targetAccount = accounts.find((account) => account.id === form.to_account_id);
    if (form.fund_flow !== 'borrow_spend' && form.account_id && !sourceAccount) return showError('原账户不可用，请重新选择账户', 'account_id');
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
        files.forEach((file, index) => uploadedFiles.current.set(file, uploaded[index]));
        setForm(previous => ({ ...previous, images: [...previous.images, ...uploaded] }));
        setFiles([]);
      }
      const payload = normalizeRecordInput({
        ...form,
        to_amount: isTransfer && !crossCurrency ? form.amount : form.to_amount,
        id: form.id || newId(),
        title: flowTitle(form),
        account_id: form.fund_flow === 'borrow_spend' ? null : form.account_id,
        images: [...form.images, ...uploaded],
      }, initial).record;
      const saved = initial && 'book_id' in initial
        ? await api.updateRecord(book.id, initial.id, payload)
        : await api.createRecord(book.id, payload);
      notify(initial ? '记录已保存' : '已记录', 'success');
      await refreshBook();
      // A failed save may already have converted the local files to server URLs.
      onSaved?.(saved, original.current.form.images.every(src => saved.images.includes(src)) &&
        original.current.files.every(file => saved.images.includes(uploadedFiles.current.get(file) ?? '')));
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
      title={payment?.heading || (initial ? '编辑记录' : isTransfer ? '转账与还款' : '手动记账')}
      wide
      footer={<div className="entry-save-actions">
        {allowCameraRecognition && form === original.current.form && !files.length && (
          <label className="entry-file-button">
            <Camera size={18} /> 拍照识别
            <input type="file" accept="image/*" capture="environment" disabled={saving} onChange={event => {
              const photo = event.currentTarget.files?.[0];
              if (!photo) return;
              onClose();
              void startRecognition([cameraReceipt(photo)]).catch(() => undefined);
            }} />
          </label>
        )}
        <Button size="large" loading={saving} onClick={save}>{payment?.sample ? '关闭示例，不入账' : initial ? '保存修改' : payment ? '提交入账' : '保存记录'}</Button>
      </div>}
    >
      <fieldset ref={fields} className="entry-fieldset" disabled={saving}>
        {payment?.notice && <p className="payment-notice" role="status">{payment.notice}</p>}
        <RecordFields allowFlow={!initial && !preset?.refund_of} value={form} invalidField={invalidField} onChange={next => {
          if (invalidField && next[invalidField] !== form[invalidField]) setInvalidField(undefined);
          setForm(next);
        }} attachments={
          <div className="entry-attachments">
            <div className="entry-attachment-actions">
              <span>凭证图片{form.images.length + files.length > 0 && ` ${form.images.length + files.length}`}</span>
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
