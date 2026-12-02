import { useEffect, useState } from 'react';
import { Camera, ChevronDown, ImagePlus, Trash2 } from 'lucide-react';
import { useApp } from '../AppContext';
import type { AccountRecord, Candidate, RecordInput, RecordType } from '../types';
import { todayISO } from '../utils/date';
import { amountInput, isPositiveAmount, newId } from '../utils/money';
import { changeRecordAmount, normalizeRecordInput } from '../utils/recordForm';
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

export function RecordFields({ value, onChange }: { value: RecordInput; onChange: (value: RecordInput) => void }) {
  const { book, accounts } = useApp();
  const [more, setMore] = useState(Boolean(value.merchant || value.note));
  const [splitNotice, setSplitNotice] = useState(false);
  useEffect(() => setSplitNotice(false), [value.id]);
  const update = <K extends keyof RecordInput>(key: K, next: RecordInput[K]) => onChange({ ...value, [key]: next });
  const toggleTag = (tag: string) => {
    update('tags', value.tags.includes(tag) ? value.tags.filter((item) => item !== tag) : [...value.tags, tag]);
  };
  const isTransfer = value.type === 'transfer';
  const toAccount = accounts.find((item) => item.id === value.to_account_id);
  const crossCurrency = isTransfer && toAccount && toAccount.currency !== value.currency;
  return (
    <div className="record-fields">
      <Segmented
        label="记录类型"
        value={value.type}
        onChange={(type) => onChange({ ...value, type, title: type === 'transfer' && !value.title ? '账户转账' : value.title })}
        options={[
          { value: 'expense', label: '支出' },
          { value: 'income', label: '收入' },
          { value: 'refund', label: '退款' },
          { value: 'transfer', label: '转账' },
        ]}
      />
      <Field label="名称">
        <input value={value.title} onChange={(event) => update('title', event.target.value)} placeholder={isTransfer ? '账户转账' : '这笔钱是什么'} autoComplete="off" />
      </Field>
      <div className="field-row">
        <Field label="金额" error={value.amount && !isPositiveAmount(value.amount) ? '请输入大于零的金额' : undefined}>
          <div className="amount-input-wrap">
            <span>{value.currency === 'CNY' ? '¥' : value.currency}</span>
            <input className="amount-input" inputMode="decimal" value={value.amount} onChange={(event) => {
              const result = changeRecordAmount(value, amountInput(event.target.value));
              if (result.splitsCanceled) setSplitNotice(true);
              onChange(result.record);
            }} placeholder="0.00" />
          </div>
          {splitNotice && <span className="field-hint" role="status">金额已修改，商品拆分已取消</span>}
        </Field>
        <Field label="币种">
          <select value={value.currency} onChange={(event) => update('currency', event.target.value)}>
            {['CNY', 'USD', 'HKD', 'EUR', 'JPY', 'USDT'].map((currency) => <option key={currency}>{currency}</option>)}
          </select>
        </Field>
      </div>
      <Field label="日期">
        <input type="date" value={value.date.slice(0, 10)} onChange={(event) => update('date', event.target.value)} />
      </Field>
      <div className={isTransfer ? 'field-row' : ''}>
        <Field label={isTransfer ? '转出账户' : '账户'} hint={!value.account_id && !isTransfer ? '可不选择，保存为未指定' : undefined}>
          <select value={value.account_id || ''} onChange={(event) => update('account_id', event.target.value || null)}>
            <option value="">{isTransfer ? '选择转出账户' : '未指定'}</option>
            {accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}
          </select>
        </Field>
        {isTransfer && (
          <Field label="转入账户">
            <select value={value.to_account_id || ''} onChange={(event) => update('to_account_id', event.target.value || null)}>
              <option value="">选择转入账户</option>
              {accounts.filter((account) => account.id !== value.account_id).map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}
            </select>
          </Field>
        )}
      </div>
      {crossCurrency && (
        <Field label={`实际转入金额（${toAccount.currency}）`}>
          <input inputMode="decimal" value={value.to_amount || ''} onChange={(event) => update('to_amount', amountInput(event.target.value))} placeholder="填写实际到账金额" />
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
      <button className="text-button more-fields-button" type="button" onClick={() => setMore((value) => !value)}>
        更多信息 <ChevronDown size={18} className={more ? 'rotate' : ''} />
      </button>
      {more && (
        <div className="more-fields">
          <Field label="商家"><input value={value.merchant || ''} onChange={(event) => update('merchant', event.target.value)} /></Field>
          <Field label="备注"><textarea rows={3} value={value.note || ''} onChange={(event) => update('note', event.target.value)} /></Field>
        </div>
      )}
    </div>
  );
}

export function RecordFormSheet({
  open,
  onClose,
  initial,
  defaultType = 'expense',
  preset,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  initial?: AccountRecord | Candidate | null;
  defaultType?: RecordType;
  preset?: Partial<RecordInput>;
  onSaved?: (record: AccountRecord) => void;
}) {
  const { api, book, accounts, refreshBook, notify } = useApp();
  const [form, setForm] = useState<RecordInput>(() => emptyRecord(book?.currency, defaultType));
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    setForm(initial ? { ...initial, tags: [...initial.tags], images: [...initial.images] } : { ...emptyRecord(book?.currency, defaultType), ...preset });
    setFiles([]);
    setError('');
  }, [book?.currency, defaultType, initial, open, preset]);
  if (!book) return null;
  const isTransfer = form.type === 'transfer';
  const save = async () => {
    setError('');
    if (!form.title.trim()) return setError('请填写名称');
    if (!isPositiveAmount(form.amount)) return setError('请填写大于零的金额');
    if (isTransfer && (!form.account_id || !form.to_account_id || form.account_id === form.to_account_id)) return setError('转账需要两个不同账户');
    const targetAccount = accounts.find((account) => account.id === form.to_account_id);
    if (isTransfer && targetAccount && targetAccount.currency !== form.currency && !isPositiveAmount(form.to_amount)) {
      return setError('跨币种转账请填写实际转入金额');
    }
    setSaving(true);
    try {
      const uploaded = files.length ? (await api.upload(book.id, files)).images : [];
      const payload = normalizeRecordInput({
        ...form,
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
      setError(reason instanceof Error ? reason.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={initial ? '编辑记录' : isTransfer ? '转账与还款' : '手工记账'}
      wide
      footer={<Button size="large" loading={saving} onClick={save}>{initial ? '保存修改' : '保存记录'}</Button>}
    >
      {error && <div className="form-error" role="alert">{error}</div>}
      <RecordFields value={form} onChange={setForm} />
      <div className="field">
        <span className="field-label">附件图片</span>
        <div className="pending-file-list">
          {form.images.map((image) => <span key={image}>已保存图片</span>)}
          {files.map((file, index) => (
            <span key={`${file.name}-${index}`}>{file.name}<button type="button" aria-label={`移除${file.name}`} onClick={() => setFiles((previous) => previous.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={17} /></button></span>
          ))}
        </div>
        <label className="file-picker-button">
          <ImagePlus size={20} /> 添加图片
          <input type="file" accept="image/*" multiple onChange={(event) => { setFiles((previous) => [...previous, ...Array.from(event.target.files || [])]); event.target.value = ''; }} />
        </label>
        <label className="file-picker-button">
          <Camera size={20} /> 拍照
          <input type="file" accept="image/*" capture="environment" onChange={(event) => { setFiles((previous) => [...previous, ...Array.from(event.target.files || [])]); event.target.value = ''; }} />
        </label>
      </div>
    </Sheet>
  );
}
