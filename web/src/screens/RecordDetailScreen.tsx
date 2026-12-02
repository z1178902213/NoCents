import { useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, CalendarDays, ImagePlus, Pencil, ReceiptText, RotateCcw, Store, Trash2, WalletCards } from 'lucide-react';
import { useApp } from '../AppContext';
import { ImageGrid } from '../components/Images';
import { RecordFormSheet } from '../components/RecordForm';
import { RecordAmount } from '../components/Records';
import { Button, EmptyState, InlineNotice, LoadingBlock, Sheet, TopBar } from '../components/ui';
import { formatDate, todayISO } from '../utils/date';
import { formatMoney } from '../utils/money';

export function RecordDetailScreen() {
  const { route, book, records, accounts, api, refreshBook, navigate, notify, loading } = useApp();
  const record = records.find((item) => item.id === route.id && item.book_id === book?.id);
  const [editOpen, setEditOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const refundPreset = useMemo(() => record ? {
    type: 'refund' as const,
    title: `退款 · ${record.title}`,
    amount: record.amount,
    currency: record.currency,
    date: todayISO(),
    account_id: record.account_id,
    category_id: record.category_id,
    tags: [...record.tags],
    refund_of: record.id,
    images: [],
  } : undefined, [record]);
  if (!record) {
    return <main className="page"><TopBar title="记录详情" back />{loading ? <LoadingBlock /> : <div className="card"><EmptyState icon={<ReceiptText size={28} />} title="记录不存在或已删除" action={<Button onClick={() => navigate('records')}>返回明细</Button>} /></div>}</main>;
  }
  const category = book?.categories.find((item) => item.id === record.category_id);
  const account = accounts.find((item) => item.id === record.account_id);
  const targetAccount = accounts.find((item) => item.id === record.to_account_id);
  const original = record.refund_of ? records.find((item) => item.id === record.refund_of) : null;
  const remove = async () => {
    setBusy(true);
    try {
      await api.deleteRecord(record.book_id, record.id);
      await refreshBook();
      notify('记录已删除', 'success');
      navigate('records');
    } catch (error) {
      notify(error instanceof Error ? error.message : '删除失败', 'error');
    } finally {
      setBusy(false);
      setDeleteOpen(false);
    }
  };
  const appendImages = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    try {
      const uploaded = await api.upload(record.book_id, files);
      await api.updateRecord(record.book_id, record.id, { images: [...record.images, ...uploaded.images] });
      await refreshBook();
      notify('图片已追加，没有新增支出', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : '图片上传失败', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="page detail-page">
      <TopBar title="记录详情" back action={<Button size="small" variant="ghost" icon={<Pencil size={18} />} onClick={() => setEditOpen(true)}>编辑</Button>} />
      <section className="card detail-amount-card">
        <span className="type-label">{record.type === 'expense' ? '支出' : record.type === 'income' ? '收入' : record.type === 'refund' ? '退款' : '转账'}</span>
        <h2>{record.title}</h2>
        <RecordAmount record={record} large />
        <span className="detail-date">{formatDate(record.date, true)}</span>
      </section>
      <section className="card detail-info-list">
        <div><CalendarDays size={20} /><span>日期</span><strong>{formatDate(record.date, true)}</strong></div>
        <div><WalletCards size={20} /><span>{record.type === 'transfer' ? '转出账户' : '账户'}</span><strong>{account?.name || '未指定'}</strong></div>
        {record.type === 'transfer' && <div><ArrowLeftRight size={20} /><span>转入账户</span><strong>{targetAccount?.name || '未指定'}</strong></div>}
        {record.type === 'transfer' && record.to_amount && <div><ArrowLeftRight size={20} /><span>实际转入</span><strong>{formatMoney(record.to_amount, targetAccount?.currency || record.currency)}</strong></div>}
        <div><ReceiptText size={20} /><span>主分类</span><strong>{category?.name || '未分类'}</strong></div>
        {record.merchant && <div><Store size={20} /><span>商家</span><strong>{record.merchant}</strong></div>}
      </section>
      {record.tags.length > 0 && <section className="detail-section"><h2>标签</h2><div className="detail-tags">{record.tags.map((tag) => <span key={tag}>{tag}</span>)}</div></section>}
      {record.note && <section className="detail-section"><h2>备注</h2><p className="detail-note">{record.note}</p></section>}
      {record.items && record.items.length > 0 && (
        <section className="detail-section"><h2>商品明细</h2><div className="card item-list">{record.items.map((item, index) => <div key={`${item.title}-${index}`}><span><strong>{item.title}</strong><span>{book?.categories.find((category) => category.id === item.category_id)?.name || '未分类'}</span></span><strong>{formatMoney(item.amount, record.currency)}</strong></div>)}</div></section>
      )}
      <section className="detail-section">
        <div className="section-heading"><h2>附件图片</h2><span>{record.images.length} 张</span></div>
        <ImageGrid images={record.images} title={`${record.title}附件`} />
        {!record.images.length && <div className="empty-images"><ImagePlus size={24} /><span>暂无附件</span></div>}
        <Button variant="secondary" icon={<ImagePlus size={20} />} loading={busy} onClick={() => fileInput.current?.click()}>追加图片</Button>
        <input ref={fileInput} className="visually-hidden" type="file" accept="image/*" multiple onChange={(event) => { const files = Array.from(event.target.files || []); event.target.value = ''; void appendImages(files); }} />
      </section>
      {record.refund_of && <InlineNotice tone="neutral">{original ? <button type="button" className="text-button" onClick={() => navigate('record', original.id)}>查看原支出：{original.title}</button> : '此退款关联的原记录已不存在'}</InlineNotice>}
      <div className="detail-actions">
        {record.type === 'expense' && <Button variant="secondary" icon={<RotateCcw size={20} />} onClick={() => setRefundOpen(true)}>退款</Button>}
        <Button variant="danger" icon={<Trash2 size={20} />} onClick={() => setDeleteOpen(true)}>删除</Button>
      </div>
      <RecordFormSheet open={editOpen} onClose={() => setEditOpen(false)} initial={record} />
      <RecordFormSheet open={refundOpen} onClose={() => setRefundOpen(false)} preset={refundPreset} onSaved={() => navigate('records')} />
      <Sheet open={deleteOpen} onClose={() => setDeleteOpen(false)} title="删除这条记录？" footer={<Button variant="danger" size="large" loading={busy} onClick={remove}>确认删除</Button>}>
        <p className="confirm-copy">将删除“{record.title}”，账户余额和统计会随之更新。</p>
        <Button variant="ghost" onClick={() => setDeleteOpen(false)}>取消</Button>
      </Sheet>
    </main>
  );
}
