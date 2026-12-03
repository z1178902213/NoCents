import { useMemo, useRef, useState } from 'react';
import { ImagePlus, Pencil, ReceiptText, RotateCcw, Trash2 } from 'lucide-react';
import { useApp } from '../AppContext';
import { ImageGrid } from '../components/Images';
import { RecordFormSheet } from '../components/RecordForm';
import { RecordAmount } from '../components/Records';
import { Button, EmptyState, InlineNotice, LoadingBlock, Sheet } from '../components/ui';
import { formatDate, todayISO } from '../utils/date';
import { compareAmounts, formatMoney, sumAmounts } from '../utils/money';

export function RecordDetailScreen() {
  const { route, book, records, accounts, api, refreshBook, navigate, goBack, notify, loading } = useApp();
  const record = records.find(item => item.id === route.id && item.book_id === book?.id);
  const [editOpen, setEditOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const refunded = record ? sumAmounts(records.filter(item => item.type === 'refund' && item.refund_of === record.id && item.currency === record.currency).map(item => item.amount)) : '0';
  const refundable = record ? sumAmounts([record.amount, `-${refunded}`]) : '0';
  const refundPreset = useMemo(() => record ? {
    type: 'refund' as const, title: `退款 · ${record.title}`, amount: refundable,
    currency: record.currency, date: todayISO(), account_id: record.account_id,
    category_id: record.category_id, tags: [...record.tags], refund_of: record.id, images: [],
  } : undefined, [record, refundable]);
  if (!record) return <Sheet open onClose={goBack} title="消费凭证与详情" className="ro-detail-sheet">{loading ? <LoadingBlock /> : <EmptyState icon={<ReceiptText size={28} />} title="记录不存在或已删除" action={<Button onClick={goBack}>返回账目</Button>} />}</Sheet>;
  const category = book?.categories.find(item => item.id === record.category_id);
  const parentCategory = category?.parent_id ? book?.categories.find(item => item.id === category.parent_id) : null;
  const account = accounts.find(item => item.id === record.account_id);
  const targetAccount = accounts.find(item => item.id === record.to_account_id);
  const original = record.refund_of ? records.find(item => item.id === record.refund_of) : null;
  const remove = async () => {
    setBusy(true);
    try {
      await api.deleteRecord(record.book_id, record.id);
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
    <Sheet open onClose={goBack} dismissDisabled={busy} title="消费凭证与详情" className="ro-detail-sheet ledger-detail">
      <div className="detail-page ro-detail-content">
        <section className="ro-detail-summary"><div><span>{{ expense: '支出', income: '收入', refund: '退款', transfer: '划转' }[record.type]}{category && ` · ${parentCategory ? parentCategory.name + ' → ' : ''}${category.name}`}</span><h2>{record.title || '未命名记录'}</h2></div><RecordAmount record={record} large /></section>
        <section className="ro-detail-information" aria-label="账目详情">
          <div><span>日期</span><strong>{formatDate(record.date, true)}</strong></div>
          <div><span>{record.type === 'income' || record.type === 'refund' ? '入账账户' : record.type === 'transfer' ? '转出 → 转入' : '支付账户'}</span><strong>{account?.name || '未指定'}{record.type === 'transfer' && ` → ${targetAccount?.name || '未指定'}`}</strong></div>
          {record.type === 'transfer' && record.to_amount && <div><span>实际转入</span><strong>{formatMoney(record.to_amount, targetAccount?.currency || record.currency)}</strong></div>}
          {record.merchant && <div><span>商家名称</span><strong>{record.merchant}</strong></div>}
          {record.note && <div><span>备注信息</span><strong>{record.note}</strong></div>}
          {record.type === 'expense' && compareAmounts(refunded, '0') > 0 && <div><span>已登记退款</span><strong>{formatMoney(refunded, record.currency)}</strong></div>}
        </section>
        {record.tags.length > 0 && <div className="ro-detail-tags">{record.tags.map(tag => <span className="ro-pill" key={tag}>#{tag}</span>)}</div>}
        {record.items && record.items.length > 0 && <section className="ro-detail-items"><h3>商品明细</h3>{record.items.map((item, index) => <div key={`${item.title}-${index}`}><span>{item.title}</span><strong>{formatMoney(item.amount, record.currency)}</strong></div>)}</section>}
        <section className="ro-detail-attachments"><div className="ro-section-heading"><h3>凭证与商品照片{record.images.length > 1 && <span className="ledger-attachment-count"> {record.images.length}</span>}</h3><Button size="small" variant="secondary" loading={busy} onClick={() => fileInput.current?.click()} icon={<ImagePlus size={15} />}>事后补图</Button></div>
          <ImageGrid featured images={record.images} title={`${record.title || '账目'}凭证`} />
          {!record.images.length && <p>尚未添加图片</p>}
          <input ref={fileInput} className="visually-hidden" tabIndex={-1} aria-hidden="true" type="file" accept="image/*" multiple onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; void appendImages(files); }} />
        </section>
        {record.refund_of && <InlineNotice>{original ? <button type="button" className="text-button" onClick={() => navigate('record', original.id)}>查看原支出：{original.title}</button> : '此退款关联的原记录已不存在'}</InlineNotice>}
        <div className="ro-detail-actions">
          <Button variant="secondary" disabled={busy} icon={<Pencil size={16} />} onClick={() => setEditOpen(true)}>编辑记录</Button>
          {record.type === 'expense' && <Button disabled={busy || compareAmounts(refundable, '0') <= 0} icon={<RotateCcw size={16} />} onClick={() => setRefundOpen(true)}>{compareAmounts(refundable, '0') > 0 ? '登记退款' : '已全额退款'}</Button>}
          <Button variant="ghost" disabled={busy} icon={<Trash2 size={16} />} onClick={() => setDeleteOpen(true)}>删除</Button>
        </div>
      </div>
    </Sheet>
    <RecordFormSheet open={editOpen} onClose={() => setEditOpen(false)} initial={record} />
    <RecordFormSheet open={refundOpen} onClose={() => setRefundOpen(false)} preset={refundPreset} />
    <Sheet open={deleteOpen} onClose={() => setDeleteOpen(false)} dismissDisabled={busy} title="删除这条记录？" footer={<Button variant="danger" size="large" loading={busy} onClick={remove}>确认删除</Button>}>
      <p className="confirm-copy">将删除“{record.title}”，账户余额和统计会随之更新。</p><Button variant="ghost" disabled={busy} onClick={() => setDeleteOpen(false)}>取消</Button>
    </Sheet>
  </>;
}
