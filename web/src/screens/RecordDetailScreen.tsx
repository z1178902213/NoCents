import { advanceEntry, flowLabel, isLoan } from '../utils/advanceSummary';
import { AdvanceForm, RepaymentForm } from '../components/Advances';
import { useMemo, useRef, useState } from 'react';
import { ImagePlus, Pencil, ReceiptText, RotateCcw, Trash2 } from 'lucide-react';
import { useApp } from '../AppContext';
import { ImageGrid } from '../components/Images';
import { RecordFormSheet } from '../components/RecordForm';
import { RecordAmount } from '../components/Records';
import { Button, EmptyState, InlineNotice, LoadingBlock, Sheet } from '../components/ui';
import { recordTime, localMinute } from '../utils/transactionTime';
import { formatDate, todayISO } from '../utils/date';
import { compareAmounts, formatMoney, sumAmounts } from '../utils/money';
import { categoryChoices, recordCategories } from '../utils/recordCategories';

export function RecordDetailScreen() {
  const { route, book, records, accounts, receivables, api, dismissSources, refreshBook, navigate, goBack, notify, loading } = useApp();
  const record = records.find(item => item.id === route.id && item.book_id === book?.id);
  const [advanceOpen, setAdvanceOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const refunded = useMemo(() => record?.type === 'expense' ? sumAmounts(records
    .filter(item => item.type === 'refund' && item.refund_of === record.id && item.currency === record.currency)
    .map(item => item.amount)) : '0', [record, records]);
  const refundable = record ? sumAmounts([record.amount, `-${refunded}`]) : '0';
  const refundPreset = useMemo(() => record ? {
    type: 'refund' as const, title: `退款 · ${record.title}`, amount: refundable,
    currency: record.currency, date: todayISO(), transaction_time: localMinute(), account_id: record.account_id,
    category_id: record.category_id, additional_category_ids: record.additional_category_ids,
    tags: [...record.tags], refund_of: record.id, images: [],
  } : undefined, [record, refundable]);
  if (!record) return <Sheet open onClose={goBack} title="账单详情" className="ro-detail-sheet">{loading ? <LoadingBlock /> : <EmptyState icon={<ReceiptText size={28} />} title="记录不存在或已删除" action={<Button onClick={goBack}>返回账目</Button>} />}</Sheet>;
  const { category_id: primary, additional_category_ids: others } = recordCategories(record);
  const categoryNames = new Map(categoryChoices(book?.categories ?? [], ' → ').map(item => [item.value, item.label]));
  const categoryName = (id: string) => categoryNames.get(id) || '原分类不可用';
  const principal = record.advance_party != null;
  const special = principal || !!record.advance_id;
  const loan = isLoan(record);
  const label = flowLabel(record);
  const due = principal ? advanceEntry(record, records).remaining : '0';
  const items = record.advance_original_items ?? record.items;
  const account = [...accounts, ...receivables].find(item => item.id === record.account_id);
  const targetAccount = [...accounts, ...receivables].find(item => item.id === record.to_account_id);
  const original = record.refund_of ? records.find(item => item.id === record.refund_of) : null;
  const remove = async () => {
    setBusy(true);
    try {
      await api.deleteRecord(record.book_id, record.id);
      if (record.source_id && !record.source_id.startsWith('excel:')) dismissSources([record.source_id]);
      await refreshBook();
      notify('记录已删除', 'success');
      setDeleteOpen(false);
      goBack();
    } catch (error) { notify(error instanceof Error ? error.message : '删除失败', 'error'); }
    finally { setBusy(false); }
  };
  const appendImages = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    try {
      const uploaded = await api.upload(record.book_id, files);
      await api.updateRecord(record.book_id, record.id, { images: [...record.images, ...uploaded.images] });
      await refreshBook();
      notify('图片已追加，没有新增支出', 'success');
    } catch (error) { notify(error instanceof Error ? error.message : '图片上传失败', 'error'); }
    finally { setBusy(false); }
  };
  return <>
    <Sheet open onClose={goBack} dismissDisabled={busy} title="账单详情" className="ro-detail-sheet ledger-detail"
      headingAction={!special && record.type === 'expense' && compareAmounts(refunded, '0') === 0
        ? <button className="to-advance" type="button" onClick={() => setAdvanceOpen(true)}>转为垫付</button> : undefined}
      footer={<div className="ro-detail-actions">
        <Button variant="ghost" aria-label="删除记录" disabled={busy} icon={<Trash2 size={18} />} onClick={() => setDeleteOpen(true)} />
        {!special && record.type === 'expense' && <Button variant="secondary" disabled={busy || compareAmounts(refundable, '0') <= 0} icon={<RotateCcw size={16} />} onClick={() => setRefundOpen(true)}>{compareAmounts(refundable, '0') > 0 ? '登记退款' : '已全额退款'}</Button>}
        {principal && <Button disabled={busy || compareAmounts(due, '0') <= 0} onClick={() => setAdvanceOpen(true)}>{compareAmounts(due, '0') > 0 ? loan ? '归还借款' : '登记收回' : '已结清'}</Button>}
        {!special && <Button disabled={busy} icon={<Pencil size={16} />} onClick={() => setEditOpen(true)}>编辑记录</Button>}
      </div>}>
      <div className="detail-page ro-detail-content">
        <section className="ro-detail-summary"><div><h2>{record.title || '未命名记录'}</h2><span>{{ expense: loan ? label : '支出', income: '收入', refund: '退款', transfer: label }[record.type]}{primary && ` · ${categoryName(primary)}`}</span></div><RecordAmount record={record} large /></section>
        <section className="ro-detail-information" aria-label="账目详情">
          <div><span>日期</span><strong>{formatDate(record.date, true)} {recordTime(record)}</strong></div>
          <div><span>{record.type === 'income' || record.type === 'refund' ? '入账账户' : record.type === 'transfer' ? '转出 → 转入' : '支付账户'}</span><strong>{account?.name || '未指定'}{record.type === 'transfer' && ` → ${targetAccount?.name || '未指定'}`}</strong></div>
          {others.length > 0 && <div><span>关联分类</span><strong>{others.map(categoryName).join('、')}</strong></div>}
          {record.advance_party && <div><span>{loan ? '出借人' : '垫付对象'}</span><strong>{record.advance_party}</strong></div>}
          {principal && <div><span>{loan ? '尚待归还' : '尚待收回'}</span><strong>{formatMoney(due, record.currency)}</strong></div>}
          {record.type === 'expense' && !!record.meal_kcal && <div><span>餐食热量</span><strong>约 {record.meal_kcal} 千卡</strong></div>}
          {!special && record.type === 'transfer' && record.to_amount && <div><span>实际转入</span><strong>{formatMoney(record.to_amount, targetAccount?.currency || record.currency)}</strong></div>}
          {record.merchant && <div><span>商家</span><strong>{record.merchant}</strong></div>}
          {record.note && <div><span>备注</span><strong>{record.note}</strong></div>}
          {record.type === 'expense' && compareAmounts(refunded, '0') > 0 && <div><span>已登记退款</span><strong>{formatMoney(refunded, record.currency)}</strong></div>}
        </section>
        {record.tags.length > 0 && <div className="ro-detail-tags">{record.tags.map(tag => <span className="ro-pill" key={tag}>#{tag}</span>)}</div>}
        <section className="ro-detail-attachments"><div className="ro-section-heading"><h3>凭证{record.images.length > 1 && <span className="ledger-attachment-count"> {record.images.length} 张</span>}</h3>{!special && <Button size="small" variant="ghost" loading={busy} onClick={() => fileInput.current?.click()} icon={<ImagePlus size={16} />}>添加图片</Button>}</div>
          <ImageGrid key={record.id} featured images={record.images} title={`${record.title || '账目'}凭证`} />
          <input ref={fileInput} className="visually-hidden" tabIndex={-1} aria-hidden="true" type="file" accept="image/*" multiple onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; void appendImages(files); }} />
        </section>
        {items && items.length > 0 && <section className="ro-detail-items"><h3>商品明细</h3>{items.map((item, index) => <div key={`${item.title}-${index}`}><span>{item.title}</span><strong>{formatMoney(item.amount, record.currency)}</strong></div>)}</section>}
        {record.refund_of && <InlineNotice>{original ? <button type="button" className="text-button" onClick={() => navigate('record', original.id)}>查看原支出：{original.title}</button> : '此退款关联的原记录已不存在'}</InlineNotice>}
      </div>
    </Sheet>
    {advanceOpen && (principal
      ? <RepaymentForm advance={record} onClose={() => setAdvanceOpen(false)} onSaved={() => setAdvanceOpen(false)} />
      : <AdvanceForm original={record} onClose={() => setAdvanceOpen(false)} onSaved={() => setAdvanceOpen(false)} />)}
    <RecordFormSheet open={editOpen} onClose={() => setEditOpen(false)} initial={record} />
    <RecordFormSheet open={refundOpen} onClose={() => setRefundOpen(false)} preset={refundPreset} />
    <Sheet open={deleteOpen} onClose={() => setDeleteOpen(false)} dismissDisabled={busy} title="删除这条记录？" footer={<Button variant="danger" size="large" loading={busy} onClick={remove}>确认删除</Button>}>
      <p className="confirm-copy">删除“{record.title}”？</p><Button variant="ghost" disabled={busy} onClick={() => setDeleteOpen(false)}>取消</Button>
    </Sheet>
  </>;
}
