import { ChevronRight, Files, FileStack, ListChecks, ScanText } from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../../AppContext';
import type { BatchSummary } from '../../api/statements';
import { Button, EmptyState, InlineNotice, LoadingBlock, Sheet, TopBar } from '../../components/ui';
import { isProcessing } from '../../utils/statements';

const stateLabel: Record<BatchSummary['status'], string> = {
  queued: '排队中', processing: '处理中', ready: '待确认', partial: '部分完成',
  done: '已完成', failed: '处理失败', undone: '已撤销',
};

export function CancelBatch({ id, onOpen }: { id: string; onOpen?: (open: boolean) => void }) {
  const { statements: { api, forget }, notify, goBack } = useApp();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const change = (next: boolean) => { setOpen(next); onOpen?.(next); };
  const remove = async () => {
    if (!api || busy) return;
    setBusy(true);
    try {
      await api.remove(id);
      forget(id);
      notify('已取消记账批次', 'success');
      goBack();
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '取消失败，请重试', 'error');
      change(false);
    } finally {
      setBusy(false);
    }
  };
  return <>
    <button type="button" className="text-button stmt-cancel" onClick={() => change(true)}>取消批次</button>
    <Sheet open={open} title="取消记账批次？" dismissDisabled={busy} onClose={() => change(false)}
      footer={<div className="form-actions">
        <Button variant="secondary" disabled={busy} onClick={() => change(false)}>保留</Button>
        <Button variant="danger" loading={busy} onClick={() => void remove()}>取消批次</Button>
      </div>}>
      <p className="confirm-copy">停止处理并移除本批未入账的结果，保留手机中的原文件。</p>
    </Sheet>
  </>;
}

export function StatementProgress({ batch, onPause }: { batch: BatchSummary; onPause?: (pause: boolean) => void }) {
  return <section className="ro-card statement-card statement-progress" aria-live="polite">
    <div className="stmt-split"><span>{stateLabel[batch.status]}</span><strong>{batch.progress}%</strong></div>
    <progress value={batch.progress} max={100} aria-label="批次进度" />
    <p>{batch.message}</p>
    <span className="stmt-muted">{batch.files.join('、')}</span>
    {!batch.applied && <CancelBatch id={batch.id} onOpen={onPause} />}
  </section>;
}

export function StatementHistory() {
  const { statements: { list, loading, error, refresh }, navigate } = useApp();
  return <main className="page statement-page">
    <TopBar title="记账批次" back />
    <div className="stmt-pair">
      <Button variant="secondary" icon={<ScanText size={18} />} onClick={() => navigate('statement')}>批量补账</Button>
      <Button variant="secondary" icon={<ListChecks size={18} />} onClick={() => navigate('reconcile')}>智能对账</Button>
    </div>
    {error && <InlineNotice tone="error"><span>{error}</span><Button variant="ghost" onClick={() => void refresh()}>重试</Button></InlineNotice>}
    {loading ? <LoadingBlock /> : !list.length && !error
      ? <EmptyState icon={<FileStack size={23} />} title="还没有记账批次" /> :
      <div className="ro-card stmt-history">{list.map(item => {
        const running = isProcessing(item);
        return <button type="button" key={item.id} onClick={() => navigate('batch', item.id)}>
          <Files size={20} aria-hidden />
          <span>
            <strong>{item.files.join('、') || (item.mode === 'batch' ? '批量补账' : '智能对账')}</strong>
            <span>{item.mode === 'batch' ? '批量补账' : '智能对账'} · {item.created_at.slice(0, 16).replace('T', ' ')}</span>
            <span>{[stateLabel[item.status], running && item.progress + '%', !!item.applied && '已处理 ' + item.applied + ' 笔',
              !!item.pending && item.status !== 'undone' && '待核对 ' + item.pending + ' 笔'].filter(Boolean).join(' · ')}</span>
          </span>
          <ChevronRight size={17} aria-hidden />
        </button>;
      })}</div>}
  </main>;
}
