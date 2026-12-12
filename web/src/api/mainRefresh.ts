import type { Book, Summary } from '../types';
import { bookStartDate, todayISO, type DateRange } from '../utils/date';
import type { BusinessApi } from './client';

export interface SummaryQuery extends DateRange {
  fromBookStart?: boolean;
  // A successful pull includes the visible period. Consume it once in useSummary.
  snapshot?: DateRange & { book: Book; value: Summary };
}

export async function readBookData(api: BusinessApi, id: string, signal?: AbortSignal) {
  const [accounts, records, tasks, gold] = await Promise.all([
    api.listAccounts(id, signal), api.listRecords(id, undefined, signal), api.listTasks(id, signal), api.listGold?.(id, signal) ?? [],
  ]);
  return {
    gold: gold.filter(item => item.book_id === id),
    accounts: accounts.filter(item => item.book_id === id),
    records: records.filter(item => item.book_id === id),
    tasks: tasks.filter(item => item.book_id === id),
  };
}

// Fetch a complete snapshot before replacing the visible data. A failed request
// leaves the last successful view intact, including its period and scroll position.
export async function readMainData(api: BusinessApi, selectedId: string, query?: SummaryQuery, signal?: AbortSignal, current = () => true) {
  const books = await api.listBooks(signal);
  if (signal?.aborted || !current()) return;
  const book = books.find(item => item.id === selectedId) || books[0];
  if (!book) return { books, book: null };
  const details = readBookData(api, book.id, signal);
  const readPeriod = async () => {
    if (!query) return;
    let { start, end } = query;
    if (query.fromBookStart) {
      // "All" may extend further back after an import, or start later after a deletion.
      const { records } = await details;
      if (signal?.aborted || !current()) return;
      end = todayISO();
      start = bookStartDate(records, book.id, end);
    }
    const value = await api.getSummary(book.id, start, end, signal);
    return { book, start, end, value };
  };
  const [data, summary] = await Promise.all([details, readPeriod()]);
  return { books, book, data, summary };
}
