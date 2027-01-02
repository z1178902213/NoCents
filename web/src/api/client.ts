import { acquireImage, imageCacheGeneration, type ImageHandle } from './imageCache';
import { receiptDateContext } from '../utils/receiptDates';
import { compareVersion } from '../utils/appUpdates';
import type {
  Account,
  AccountRecord,
  AdvanceInput,
  RepaymentInput,
  GoldAccount,
  GoldInput,
  AiSettings,
  Book,
  BookAppearance,
  BookCreate,
  BookPatch,
  DateContext,
  ImportPreview,
  ImportResult,
  MagpieProvider,
  MagpieRoute,
  MagpieStatus,
  WorkBuddyAuth,
  WorkBuddyCapability,
  RecognitionTask,
  RecordInput,
  ReceiptPosting,
  RecordQuery,
  Summary,
} from '../types';

export interface BusinessApi {
  createAdvance(bookId: string, input: AdvanceInput): Promise<AccountRecord>;
  repayAdvance(bookId: string, advanceId: string, input: RepaymentInput): Promise<AccountRecord>;
  listBooks(signal?: AbortSignal): Promise<Book[]>;
  createBook(input: BookCreate): Promise<Book>;
  updateBook(id: string, input: BookPatch): Promise<Book>;
  deleteBook(id: string): Promise<{ ok: true }>;
  listGold?(bookId: string, signal?: AbortSignal): Promise<GoldAccount[]>;
  supportsGoldTrades?(): Promise<boolean>;
  saveGold?(bookId: string, input: GoldInput, id?: string): Promise<{ id: string }>;
  deleteGold?(bookId: string, id: string): Promise<{ ok: true }>;
  listAccounts(bookId: string, signal?: AbortSignal): Promise<Account[]>;
  createAccount(bookId: string, input: Partial<Account> & { prevent_duplicate?: boolean }): Promise<Account>;
  updateAccount(bookId: string, accountId: string, input: Partial<Account>): Promise<Account>;
  deleteAccount(bookId: string, accountId: string): Promise<{ ok: true }>;
  listRecords(bookId: string, query?: RecordQuery, signal?: AbortSignal): Promise<AccountRecord[]>;
  createRecord(bookId: string, input: RecordInput): Promise<AccountRecord>;
  batchRecords(bookId: string, records: ReceiptPosting[]): Promise<AccountRecord[]>;
  updateRecord(bookId: string, recordId: string, input: Partial<RecordInput>): Promise<AccountRecord>;
  deleteRecord(bookId: string, recordId: string): Promise<{ ok: true }>;
  getSummary(bookId: string, start?: string, end?: string, signal?: AbortSignal): Promise<Summary>;
  upload(bookId: string, files: File[]): Promise<{ images: string[] }>;
  recognize(bookId: string, files: File[], note: string, images?: string[], context?: DateContext): Promise<RecognitionTask>;
  listTasks(bookId: string, signal?: AbortSignal): Promise<RecognitionTask[]>;
  getTask(bookId: string, taskId: string): Promise<RecognitionTask>;
  retryTask(bookId: string, taskId: string): Promise<RecognitionTask>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function normalizedServer(value: string): string {
  return value.trim().replace(/\/+$/, '').replace(/\/api$/, '');
}

export class RealApi implements BusinessApi {
  private server = '';
  private accessKey = '';

  configure(serverUrl: string, accessKey: string) {
    this.server = normalizedServer(serverUrl);
    this.accessKey = accessKey.trim();
  }

  get serverUrl() {
    return this.server;
  }

  private headers(json = true): HeadersInit {
    return {
      ...(json ? { 'Content-Type': 'application/json' } : {}),
      ...(this.accessKey ? { 'X-Access-Key': this.accessKey } : {}),
    };
  }

  protected async request<T>(path: string, init: RequestInit = {}, json = true, binaryResponse = false): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.server}/api${path}`, {
        ...init,
        headers: { ...this.headers(json), ...init.headers },
      });
    } catch (error) {
      throw new ApiError(error instanceof Error && error.message ? `无法连接服务器：${error.message}` : '无法连接服务器');
    }
    if (!response.ok) {
      let message = `请求失败（${response.status}）`;
      try {
        const body = (await response.json()) as { detail?: string | { msg?: string }[] };
        if (typeof body.detail === 'string') message = body.detail;
        else if (Array.isArray(body.detail)) message = body.detail.map((item) => item.msg).filter(Boolean).join('；') || message;
      } catch {
        // Keep the HTTP fallback message.
      }
      if (path.includes('/fund-records') && [404,405].includes(response.status)) message = '请更新记账服务后再记垫付或借款';
      if (path.includes('/receipt-records') && [404,405].includes(response.status)) message = '请更新记账服务后再自动创建账户，本次未入账';
      throw new ApiError(message, response.status);
    }
    if (response.status === 204) return undefined as T;
    const contentType = response.headers.get('content-type') || '';
    if (binaryResponse && !contentType.includes('text/html')) return response.blob() as Promise<T>;
    if (!contentType.includes('application/json')) throw new ApiError('请先连接正确的智账服务器');
    return response.json() as Promise<T>;
  }

  createAdvance(bookId: string, input: AdvanceInput) {
    return this.request<AccountRecord>(`/books/${bookId}/advances`, { method: 'POST', body: JSON.stringify(input) });
  }
  repayAdvance(bookId: string, advanceId: string, input: RepaymentInput) {
    return this.request<AccountRecord>(`/books/${bookId}/advances/${advanceId}/repayments`, { method: 'POST', body: JSON.stringify(input) });
  }
  health() {
    return this.request<{ status: string; version: string }>('/health');
  }
  suggestPayment(bookId: string, hint: { source: string; merchant: string; type: 'expense' | 'refund' }, signal: AbortSignal) {
    return this.request<Pick<RecordInput, 'title' | 'category_id' | 'additional_category_ids' | 'tags'>>(
      `/books/${bookId}/payment-suggestion`, { method: 'POST', body: JSON.stringify(hint), signal });
  }

  async listBooks(signal?: AbortSignal) {
    const server = this.server;
    const books = await this.request<Book[]>('/books', { signal });
    if (!Array.isArray(books)) throw new ApiError('服务器未返回账本列表，请检查地址');
    return books.map(book => this.mergeBookAppearance(server, book));
  }
  private appearanceKey(server: string, id: string) {
    return `jianzhang:book-appearance:${encodeURIComponent(server)}:${id}`;
  }
  private mergeBookAppearance(server: string, book: Book, input?: BookAppearance): Book {
    // Servers without the additive appearance fields still save the name normally.
    // Keep their appearance edits device-local, and sync on an explicit save after an upgrade.
    const key = this.appearanceKey(server, book.id);
    const supported = 'description' in book && 'icon' in book && 'cover_image' in book;
    const changed = input && ('description' in input || 'icon' in input || 'cover_image' in input);
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null') as BookAppearance | null;
      if (supported && changed) { localStorage.removeItem(key); return book; }
      if (!supported && changed) {
        const appearance = { ...saved, ...(input.description !== undefined ? { description: input.description } : {}), ...(input.icon !== undefined ? { icon: input.icon } : {}), ...('cover_image' in input ? { cover_image: input.cover_image } : {}) };
        if (!appearance.description && (!appearance.icon || appearance.icon === 'book') && !appearance.cover_image) {
          localStorage.removeItem(key);
          return book;
        }
        localStorage.setItem(key, JSON.stringify(appearance));
        return { ...book, ...appearance, appearance_local: true };
      }
      if (saved && (!supported || (!book.description && book.icon === 'book' && !book.cover_image))) return { ...book, ...saved, appearance_local: true };
    } catch {
      if (!supported && changed) throw new ApiError('账本名称已保存，但本机空间不足，无法保存账本外观');
    }
    return book;
  }
  async createBook(input: BookCreate) {
    const server = this.server;
    return this.mergeBookAppearance(server, await this.request<Book>('/books', { method: 'POST', body: JSON.stringify(input) }), input);
  }
  async updateBook(id: string, input: BookPatch) {
    const server = this.server;
    return this.mergeBookAppearance(server, await this.request<Book>(`/books/${id}`, { method: 'PATCH', body: JSON.stringify(input) }), input);
  }
  async deleteBook(id: string) {
    const server = this.server;
    const result = await this.request<{ ok: true }>(`/books/${id}`, { method: 'DELETE' });
    try { localStorage.removeItem(this.appearanceKey(server, id)); } catch { /* Storage may be disabled. */ }
    return result;
  }
  async listGold(bookId: string, signal?: AbortSignal) {
    try {
      return await this.request<GoldAccount[]>(`/books/${bookId}/gold`, { signal });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return [];
      throw error;
    }
  }
  // With no holding to inspect, older servers can silently discard a trade price.
  async supportsGoldTrades() {
    try {
      const { status, version } = await this.health();
      return status === 'ok' && compareVersion(version, '1.6.0') >= 0;
    } catch {
      return false;
    }
  }
  async saveGold(bookId: string, input: GoldInput, id?: string) {
    try {
      return await this.request<{ id: string }>(`/books/${bookId}/gold${id ? '/' + id : ''}`, {
        method: id ? 'PUT' : 'POST', body: JSON.stringify(input),
      });
    } catch (error) {
      if (!id && error instanceof ApiError && error.status === 404) throw new ApiError('请先更新智账服务以使用黄金账户');
      throw error;
    }
  }
  deleteGold(bookId: string, id: string) {
    return this.request<{ ok: true }>(`/books/${bookId}/gold/${id}`, { method: 'DELETE' });
  }
  private iconKey(server: string, bookId: string, id: string) {
    return `jianzhang:account-icon:${encodeURIComponent(server)}:${bookId}:${id}`;
  }
  private mergeIcon(server: string, account: Account, icon?: string) {
    const key = this.iconKey(server, account.book_id, account.id);
    try {
      if (icon !== undefined) {
        if ('icon' in account || !icon) localStorage.removeItem(key);
        else localStorage.setItem(key, icon);
      }
      const saved = !account.icon && localStorage.getItem(key);
      if (saved) return { ...account, icon: saved };
    } catch {
      if (!('icon' in account) && icon) throw new ApiError('账户已保存，本机无法保存图标');
    }
    return account;
  }
  async listAccounts(bookId: string, signal?: AbortSignal) {
    const server = this.server;
    const accounts = await this.request<Account[]>(`/books/${bookId}/accounts`, { signal });
    return accounts.map(account => this.mergeIcon(server, account));
  }
  async createAccount(bookId: string, input: Partial<Account> & { prevent_duplicate?: boolean }) {
    const server = this.server;
    const account = await this.request<Account>(`/books/${bookId}/accounts`, { method: 'POST', body: JSON.stringify(input) });
    return this.mergeIcon(server, account, input.icon);
  }
  async updateAccount(bookId: string, accountId: string, input: Partial<Account>) {
    const server = this.server;
    const account = await this.request<Account>(`/books/${bookId}/accounts/${accountId}`, { method: 'PATCH', body: JSON.stringify(input) });
    return this.mergeIcon(server, account, input.icon);
  }
  async deleteAccount(bookId: string, accountId: string) {
    const key = this.iconKey(this.server, bookId, accountId);
    const result = await this.request<{ ok: true }>(`/books/${bookId}/accounts/${accountId}`, { method: 'DELETE' });
    try { localStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
    return result;
  }
  listRecords(bookId: string, query: RecordQuery = {}, signal?: AbortSignal) {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, value]) => typeof value === 'string' && value && params.set(key, value));
    return this.request<AccountRecord[]>(`/books/${bookId}/records${params.toString() ? `?${params}` : ''}`, { signal });
  }
  createRecord(bookId: string, input: RecordInput) {
    // Older servers silently ignore unrecognized fields. Never send these as ordinary expenses.
    const route = input.fund_flow ? 'fund-records' : 'records';
    return this.request<AccountRecord>(`/books/${bookId}/${route}`, { method: 'POST', body: JSON.stringify(input) });
  }
  batchRecords(bookId: string, records: ReceiptPosting[]) {
    const route = records.some(row => row.ensure_accounts) ? 'receipt-records'
      : records.some(row => row.fund_flow) ? 'fund-records' : 'records';
    return this.request<AccountRecord[]>(`/books/${bookId}/${route}/batch`, {
      method: 'POST',
      body: JSON.stringify({ records }),
    });
  }
  updateRecord(bookId: string, recordId: string, input: Partial<RecordInput>) {
    return this.request<AccountRecord>(`/books/${bookId}/records/${recordId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }
  deleteRecord(bookId: string, recordId: string) {
    return this.request<{ ok: true }>(`/books/${bookId}/records/${recordId}`, { method: 'DELETE' });
  }
  getSummary(bookId: string, start?: string, end?: string, signal?: AbortSignal) {
    const params = new URLSearchParams();
    if (start) params.set('start', start);
    if (end) params.set('end', end);
    return this.request<Summary>(`/books/${bookId}/summary${params.toString() ? `?${params}` : ''}`, { signal });
  }
  private async sendImages<T extends { images: string[] }>(path: string, data: FormData, files: File[], existing: string[] = []) {
    const server = this.server;
    const key = this.accessKey;
    const cacheGeneration = imageCacheGeneration();
    const result = await this.request<T>(path, { method: 'POST', body: data }, false);
    // The server stores files verbatim in multipart order, after any reused sources.
    if (files.length && cacheGeneration === imageCacheGeneration() && server === this.server && key === this.accessKey &&
        result.images.length === existing.length + files.length && existing.every((src, i) => result.images[i] === src)) {
      files.forEach((file, i) => {
        void this.openImage(result.images[existing.length + i], false, file)
          .then(handle => handle.release()).catch(() => undefined);
      });
    }
    return result;
  }
  upload(bookId: string, files: File[]) {
    const data = new FormData();
    files.forEach((file) => data.append('files', file));
    return this.sendImages(`/books/${bookId}/uploads`, data, files);
  }
  recognize(bookId: string, files: File[], note: string, images: string[] = [], context = receiptDateContext(files, images)) {
    const data = new FormData();
    files.forEach((file) => data.append('files', file));
    data.append('note', note);
    data.append('images', JSON.stringify(images));
    data.append('date_context', JSON.stringify(context));
    return this.sendImages<RecognitionTask>(`/books/${bookId}/recognize`, data, files, images);
  }
  listTasks(bookId: string, signal?: AbortSignal) {
    return this.request<RecognitionTask[]>(`/books/${bookId}/tasks`, { signal });
  }
  getTask(bookId: string, taskId: string) {
    return this.request<RecognitionTask>(`/books/${bookId}/tasks/${taskId}`);
  }
  retryTask(bookId: string, taskId: string) {
    return this.request<RecognitionTask>(`/books/${bookId}/tasks/${taskId}/retry`, { method: 'POST' });
  }
  getSettings() {
    return this.request<AiSettings>('/settings');
  }
  updateSettings(input: Partial<AiSettings> & { clear_key?: boolean }) {
    return this.request<AiSettings>('/settings', { method: 'PUT', body: JSON.stringify(input) });
  }
  getModels() {
    return this.request<{ models: string[] }>('/ai/models');
  }
  testAi(vision: boolean) {
    return this.request<{ ok: boolean; message: string; models?: string[]; probes?: boolean[] }>('/ai/test', {
      method: 'POST',
      body: JSON.stringify({ vision }),
    });
  }
  previewImport(bookId: string, file: File, sheet?: string) {
    const data = new FormData();
    data.append('file', file);
    if (sheet) data.append('sheet', sheet);
    return this.request<ImportPreview>(`/books/${bookId}/imports/preview`, { method: 'POST', body: data }, false);
  }
  commitImport(bookId: string, sessionId: string, rows?: RecordInput[]) {
    return this.request<ImportResult>(`/books/${bookId}/imports/commit`, {
      method: 'POST',
      body: JSON.stringify({ session_id: sessionId, ...(rows ? { rows } : {}) }),
    });
  }
  magpieStatus() {
    return this.request<MagpieStatus>('/magpie/status');
  }
  openMagpieWeb(target: 'providers' | 'network' = 'providers') {
    const query = target === 'network' ? '?target=network' : '';
    return this.request<{ url: string }>('/magpie/web-session' + query, { method: 'POST' });
  }
  magpieModels() {
    return this.request<{ models: string[] }>('/magpie/models');
  }
  magpieProviders() {
    return this.request<{ providers: MagpieProvider[]; workbuddy: WorkBuddyCapability }>('/magpie/providers');
  }
  magpieRoutes() {
    return this.request<{ routes: MagpieRoute[] }>('/magpie/routes');
  }
  updateMagpieRoutes(routes: MagpieRoute[]) {
    return this.request<{ routes: MagpieRoute[] }>('/magpie/routes', { method: 'PUT', body: JSON.stringify({ routes }) });
  }
  startWorkBuddy(input: { agent_id?: string; site?: string; user?: string } = {}) {
    return this.request<WorkBuddyAuth>('/magpie/workbuddy/start', { method: 'POST', body: JSON.stringify(input) });
  }
  workBuddyStatus(id: string) {
    return this.request<WorkBuddyAuth>(`/magpie/workbuddy/status/${id}`);
  }
  workBuddyCallback(id: string, url: string) {
    return this.request<WorkBuddyAuth>(`/magpie/workbuddy/callback/${id}`, { method: 'POST', body: JSON.stringify({ url }) });
  }
  cancelWorkBuddy(id: string) {
    return this.request<WorkBuddyAuth>(`/magpie/workbuddy/cancel/${id}`, { method: 'POST', body: '{}' });
  }

  imageUrl(image: string): string {
    if (/^(https?:|blob:|data:)/.test(image) || image.startsWith('/demo/')) return image;
    return `${this.server}${image.startsWith('/') ? image : `/${image}`}`;
  }

  async openImage(image: string, fullSize = false, uploaded?: File): Promise<ImageHandle> {
    const url = this.imageUrl(image);
    if (!image.startsWith('/api/files/')) {
      // Local draft URLs are owned by their creator. Never forward credentials to external images.
      return { url, release() {}, invalidate() {} };
    }
    const headers = this.headers(false);
    return acquireImage(JSON.stringify([url, this.accessKey]), fullSize, async () => {
      if (uploaded) return uploaded;
      const response = await fetch(url, { headers, cache: 'no-store' });
      const type = response.headers.get('content-type') || '';
      if (!response.ok || /text\/html|application\/json/i.test(type)) throw new ApiError('图片加载失败', response.status);
      return response.blob();
    });
  }

  restoreBackup(file: File) {
    const data = new FormData();
    data.append('file', file);
    return this.request<{ ok: true }>('/backup/restore', { method: 'POST', body: data }, false);
  }
  async download(path: string): Promise<Blob> {
    return this.request<Blob>(path, {}, false, true);
  }
}

export const realApi = new RealApi();
