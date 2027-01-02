import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppPreferences, RecognitionTask, Route } from '../types';
import { isProcessing, transferredTask, type ReviewItem } from '../utils/statements';
import { createStatementApi, type Batch, type BatchSummary, type StatementApi } from './statements';

interface StatementInput {
  id: string;
  files: File[];
  task?: RecognitionTask;
  note?: string;
}
interface ListState {
  owner: StatementApi | null;
  list: BatchSummary[];
  loading: boolean;
  error: string;
}
const empty: ListState = { owner: null, list: [], loading: true, error: '' };

export function useStatements(bookId: string, prefs: AppPreferences, route: Route, finish: (tasks: RecognitionTask[]) => void) {
  const api = useMemo(() => !bookId || prefs.demoMode ? null : createStatementApi(prefs.serverUrl, prefs.accessKey, bookId),
    [bookId, prefs.demoMode, prefs.serverUrl, prefs.accessKey]);
  const cache = useMemo(() => new Map<string, { revision: number; rows: ReviewItem[] }>(), [api]);
  const transfers = useMemo(() => new Map<string, RecognitionTask>(), [api]);
  const [input, setInput] = useState<(StatementInput & { owner: StatementApi }) | null>(null);
  const [result, setResult] = useState<ListState>(empty);
  const current = useRef(api);
  current.current = api;
  const requestId = useRef(0);
  const state = result.owner === api ? result : empty;
  const pending = useMemo(() => state.list.filter(row => !['undone', 'done'].includes(row.status)), [state.list]);
  const polling = pending.some(row => isProcessing(row) && !(route.name === 'batch' && route.id === row.id));
  const history = route.name === 'batches';

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!api || api !== current.current) return;
    const id = ++requestId.current;
    try {
      const list = await api.list(signal);
      if (!signal?.aborted && requestId.current === id && current.current === api) {
        setResult({ owner: api, list, loading: false, error: '' });
      }
    } catch (error) {
      if (!signal?.aborted && requestId.current === id && current.current === api) {
        setResult(old => ({ owner: api, list: old.owner === api ? old.list : [], loading: false,
          error: error instanceof Error ? error.message : '未能读取记账批次' }));
      }
    }
  }, [api]);

  useEffect(() => {
    const controller = new AbortController();
    setInput(null);
    setResult(empty);
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    if (route.name !== 'statement') setInput(null);
  }, [route.name]);

  useEffect(() => {
    if (!api) return;
    let busy = false;
    const controller = new AbortController();
    const check = async () => {
      if (document.hidden || busy) return;
      busy = true;
      await refresh(controller.signal);
      busy = false;
    };
    if (history) void check();
    const timer = polling ? window.setInterval(check, 3500) : undefined;
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [api, history, polling, refresh]);

  // The source task stays available after a failed conversion or cancelled import.
  const completeTransfer = useCallback((row: BatchSummary) => {
    const task = transfers.get(row.id);
    if (!task || !transferredTask(row)) return;
    transfers.delete(row.id);
    finish([task]);
  }, [transfers, finish]);
  useEffect(() => { state.list.forEach(completeTransfer); }, [state.list, completeTransfer]);

  const remember = useCallback((batch: Batch, source?: RecognitionTask) => {
    if (!api || api !== current.current || batch.book_id !== bookId) return false;
    requestId.current++;
    if (source) transfers.set(batch.id, source);
    completeTransfer(batch);
    const { id, status, mode, files, created_at, updated_at, progress, message, pending, applied } = batch;
    const summary = { id, book_id: bookId, status, mode, files, created_at, updated_at, progress, message, pending, applied };
    setResult(old => ({ owner: api, list: [summary, ...old.list.filter(row => old.owner === api && row.id !== id)],
      loading: false, error: '' }));
    return true;
  }, [api, bookId, transfers, completeTransfer]);

  const forget = useCallback((id: string) => {
    if (!api || api !== current.current) return;
    requestId.current++;
    cache.delete(id);
    transfers.delete(id);
    setResult(old => ({ ...old, list: old.list.filter(row => row.id !== id) }));
  }, [api, cache, transfers]);

  const begin = useCallback((draft: StatementInput) => {
    if (!api || api !== current.current) return false;
    setInput({ ...draft, owner: api });
    return true;
  }, [api]);

  return useMemo(() => ({ api, cache, input: input?.owner === api ? input : null, begin,
    list: state.list, error: state.error, loading: state.loading, pending,
    refresh, remember, forget,
  }), [api, cache, input, begin, state, pending, refresh, remember, forget]);
}
