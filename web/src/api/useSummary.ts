import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../AppContext';
import type { Summary } from '../types';
import type { SummaryQuery } from './mainRefresh';

export function useSummary(start?: string, end?: string, refreshKey?: unknown, fromBookStart = false) {
  const { api, book, route, summaryQueries } = useApp();
  const query = useRef<SummaryQuery>({});
  useEffect(() => {
    Object.assign(query.current, { start, end, fromBookStart });
    summaryQueries.set(route.name, query.current);
    return () => { summaryQueries.delete(route.name); };
  }, [start, end, fromBookStart, route.name, summaryQueries]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  useEffect(() => {
    let active = true;
    const snapshot = query.current.snapshot;
    query.current.snapshot = undefined;
    if (!book) {
      setSummary(null);
      setLoading(false);
      setError('');
      return;
    }
    if (snapshot?.book === book && snapshot.start === start && snapshot.end === end) {
      setSummary(snapshot.value);
      setLoading(false);
      setError('');
      return;
    }
    setLoading(true);
    setError('');
    api
      .getSummary(book.id, start, end)
      .then((result) => active && setSummary(result))
      .catch((reason) => active && setError(reason instanceof Error ? reason.message : '统计加载失败'))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [api, book, start, end, refreshKey, version]);
  return { summary, loading, error, reload };
}
