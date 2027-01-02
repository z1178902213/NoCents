import type { AccountRecord, AccountSuggestion, DateContext, RecordInput } from '../types';
import { receiptDateContext } from '../utils/receiptDates';
import { ApiError, RealApi } from './client';

export type StatementMode = 'batch' | 'reconcile';
export type StatementAction = 'create' | 'link' | 'replace' | 'delete' | 'dismiss';
export type Adjustment = 'adjustment' | 'expense' | 'income';
export type ColumnMap = Record<string, number>;
export interface MappingRequest {
  key: string;
  headers: string[];
  suggested: ColumnMap;
  sample: string[][];
  file?: string;
  sheet?: string;
}

export interface StatementOptions {
  mode: StatementMode;
  account_id?: string;
  month?: string;
  opening?: string;
  closing?: string;
  anchor_date?: string;
  anchor_balance?: string;
  note?: string;
  date_context?: DateContext;
  images?: string[];
  task_id?: string;
  use_ai?: boolean;
  mappings?: Record<string, ColumnMap>;
}

export interface BatchSummary {
  id: string;
  book_id: string;
  mode: StatementMode;
  status: 'queued' | 'processing' | 'ready' | 'partial' | 'done' | 'failed' | 'undone';
  created_at: string;
  updated_at: string;
  progress: number;
  message: string;
  files: string[];
  pending: number;
  applied: number;
}

export interface Source {
  file: string;
  row: number;
  page?: number;
  sheet?: string;
  position?: number;
  image?: string;
  channel?: string;
  reference?: string;
}

export interface Entry {
  id: string;
  group: 'new' | 'matched' | 'suspect' | 'ignored' | 'correction' | 'extra';
  action: StatementAction;
  reason: string;
  record: RecordInput;
  posted_date?: string | null;
  target?: AccountRecord;
  related_id?: string;
  alternatives?: AccountRecord[];
  sources: Source[];
  applied?: boolean;
  suggestion?: AccountSuggestion;
  replaces_adjustment?: { id: string; date: string; amount: string; reason: string };
}

export interface Decision {
  id: string;
  action: StatementAction;
  record?: RecordInput;
  target_id?: string;
  create_account?: boolean;
  replace_adjustment?: boolean;
}

export interface Balance {
  currency: string;
  account_id: string;
  opening?: string | null;
  closing?: string | null;
  ledger_opening?: string | null;
  ledger_closing?: string | null;
  projected?: string | null;
  difference?: string | null;
  first_gap?: string | null;
  gap?: string | null;
  opening_difference?: string | null;
  complete: boolean;
  can_adjust: boolean;
  reason: string;
}

export interface Batch extends BatchSummary {
  revision: number;
  options: StatementOptions;
  warnings: string[];
  entries: Entry[];
  mappings: MappingRequest[];
  balance?: Balance | null;
  changes: { title: string; action: string; amount: string; currency?: string }[];
  can_undo: boolean;
}

// Do not serialize the import form. In particular, a local unlock password is never an option.
function allowedOptions(options: Partial<StatementOptions>) {
  const { mode, account_id, month, opening, closing, anchor_date, anchor_balance, note,
    date_context, images, task_id, use_ai, mappings } = options;
  return { mode, account_id, month, opening, closing, anchor_date, anchor_balance, note,
    date_context, images, task_id, use_ai, mappings };
}

class StatementClient extends RealApi {
  private readonly base: string;
  constructor(private readonly bookId: string) {
    super();
    this.base = '/books/' + encodeURIComponent(bookId) + '/batches';
  }

  private async send<T>(path: string, init: RequestInit = {}) {
    try {
      return await this.request<T>(this.base + path, init, !(init.body instanceof FormData));
    } catch (error) {
      if (!path && error instanceof ApiError && [404, 405].includes(error.status)) {
        throw new ApiError('请先更新智账服务，再使用批量补账与智能对账', error.status);
      }
      throw error;
    }
  }

  async list(signal?: AbortSignal) {
    const rows = await this.send<BatchSummary[]>('', { signal });
    if (!Array.isArray(rows)) throw new ApiError('未收到记账批次列表');
    return rows.filter(item => item.book_id === this.bookId);
  }

  private async batch(id: string, suffix: string, init: RequestInit) {
    const path = id ? '/' + encodeURIComponent(id) + suffix : '';
    const result = await this.send<Batch>(path, init);
    if (result.book_id !== this.bookId) throw new ApiError('批次与当前账本不匹配');
    if (!result.id || (id && result.id !== id)) throw new ApiError('返回的记账批次不匹配');
    return result;
  }

  create(files: File[], options: StatementOptions) {
    const body = new FormData();
    for (const file of files) body.append('files', file, file.name);
    body.append('options', JSON.stringify({
      ...allowedOptions(options), date_context: options.date_context ?? receiptDateContext(files, options.images),
    }));
    return this.batch('', '', { method: 'POST', body });
  }
  get(id: string, signal?: AbortSignal) {
    return this.batch(id, '', { signal });
  }
  retry(id: string, options: Partial<StatementOptions> = {}) {
    return this.batch(id, '/retry', { method: 'POST', body: JSON.stringify(allowedOptions(options)) });
  }
  preview({ id, revision }: Batch, decisions: Decision[], signal?: AbortSignal) {
    return this.batch(id, '/preview', { method: 'POST', body: JSON.stringify({ revision, decisions }), signal });
  }
  commit({ id, revision }: Batch, decisions: Decision[]) {
    return this.batch(id, '/commit', { method: 'POST', body: JSON.stringify({ revision, decisions }) });
  }
  adjust({ id, revision }: Batch, type: Adjustment, reason: string) {
    return this.batch(id, '/adjust', { method: 'POST', body: JSON.stringify({ revision, type, reason }) });
  }
  undo({ id, revision }: Batch) {
    return this.batch(id, '/undo', { method: 'POST', body: JSON.stringify({ revision }) });
  }
  async remove(id: string) {
    await this.send('/' + encodeURIComponent(id), { method: 'DELETE' });
  }
}

// Each open book owns its own connection. Switching servers cannot redirect an in-flight upload.
export function createStatementApi(server: string, key: string, bookId: string) {
  const api = new StatementClient(bookId);
  api.configure(server, key);
  return api;
}
export type StatementApi = ReturnType<typeof createStatementApi>;
