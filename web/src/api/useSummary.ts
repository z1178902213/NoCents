import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../AppContext';
import type { Summary } from '../types';

export function useSummary(start?: string, end?: string, refreshKey?: unknown) {
  const { api, book } = useApp();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  useEffect(() => {
    let active = true;
    if (!book) {
      setSummary(null);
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
