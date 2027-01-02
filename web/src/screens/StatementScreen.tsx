import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../AppContext';
import type { Batch } from '../api/statements';
import { Button, EmptyState, InlineNotice, LoadingBlock, TopBar } from '../components/ui';
import { isProcessing } from '../utils/statements';
import { BatchReview } from './statements/BatchReview';
import { StatementForm } from './statements/StatementForm';
import { StatementHistory, StatementProgress } from './statements/StatementHistory';
import '../styles/statements.css';

function BatchDetail({ id }: { id: string }) {
  const { statements, navigate } = useApp();
  const { api, remember } = statements;
  const [batch, setBatch] = useState<Batch>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const running = !batch || isProcessing(batch);
  const update = useCallback((next: Batch) => {
    if (next.id !== id || !remember(next)) return;
    setBatch(next);
    setError('');
  }, [id, remember]);
  useEffect(() => {
    if (!api || !running || paused) return;
    const controller = new AbortController();
    let started = false;
    let timer: ReturnType<typeof setTimeout>;
    let busy = false;
    const read = async () => {
      if (controller.signal.aborted || document.hidden || busy) return;
      clearTimeout(timer);
      busy = true;
      try {
        const next = await api.get(id, controller.signal);
        if (controller.signal.aborted) return;
        started = true;
        update(next);
        if (isProcessing(next)) timer = setTimeout(read, 1700);
      } catch (reason) {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : '读取批次失败');
        if (started) timer = setTimeout(read, 4500);
      } finally {
        busy = false;
      }
    };
    void read();
    window.addEventListener('online', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('online', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [api, id, retry, running, update, paused]);

  if (!batch) return <main className="page statement-page"><TopBar title="记账批次" back />
    {error ? <InlineNotice tone="error"><span>{error}</span>
      <Button variant="secondary" onClick={() => { setError(''); setRetry(n => n + 1); }}>重试</Button>
    </InlineNotice> : <LoadingBlock label="正在读取批次" />}
  </main>;
  if (running) return <main className="page statement-page">
    <TopBar title={batch.mode === 'reconcile' ? '智能对账' : '批量补账'} back />
    <StatementProgress batch={batch} onPause={setPaused} />
    {error && <InlineNotice tone="warning">连接中断，正在重试</InlineNotice>}
    <Button variant="secondary" onClick={() => navigate('home')}>回概览，后台继续</Button>
  </main>;
  return <BatchReview key={batch.revision} batch={batch} onUpdate={update} />;
}

export function StatementScreen() {
  const { route, statements, goBack } = useApp();
  if (!statements.api) return <main className="page statement-page">
    <TopBar title="记账批次" back />
    <EmptyState title="请先连接账本" action={<Button onClick={goBack}>返回</Button>} />
  </main>;
  if (route.name === 'batches') return <StatementHistory />;
  if (route.name === 'batch' && route.id) return <BatchDetail id={route.id} />;
  return <StatementForm />;
}
