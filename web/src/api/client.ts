import type {
  Account,
  AccountRecord,
  AiSettings,
  Book,
  BookAppearance,
  BookCreate,
  BookPatch,
  ImportPreview,
  ImportResult,
  MagpieProvider,
  MagpieRoute,
  MagpieStatus,
  WorkBuddyAuth,
  WorkBuddyCapability,
  RecognitionTask,
  RecordInput,
  RecordQuery,
  Summary,
} from '../types';

export interface BusinessApi {
  listBooks(): Promise<Book[]>;
  createBook(input: BookCreate): Promise<Book>;
  updateBook(id: string, input: BookPatch): Promise<Book>;
  deleteBook(id: string): Promise<{ ok: true }>;
  listAccounts(bookId: string): Promise<Account[]>;
  createAccount(bookId: string, input: Partial<Account>): Promise<Account>;
  updateAccount(bookId: string, accountId: string, input: Partial<Account>): Promise<Account>;
  deleteAccount(bookId: string, accountId: string): Promise<{ ok: true }>;
  listRecords(bookId: string, query?: RecordQuery): Promise<AccountRecord[]>;
  createRecord(bookId: string, input: RecordInput): Promise<AccountRecord>;
  batchRecords(bookId: string, records: RecordInput[]): Promise<AccountRecord[]>;
  updateRecord(bookId: string, recordId: string, input: Partial<RecordInput>): Promise<AccountRecord>;
  deleteRecord(bookId: string, recordId: string): Promise<{ ok: true }>;
  getSummary(bookId: string, start?: string, end?: string): Promise<Summary>;
  upload(bookId: string, files: File[]): Promise<{ images: string[] }>;
  recognize(bookId: string, files: File[], note: string, images?: string[]): Promise<RecognitionTask>;
  listTasks(bookId: string): Promise<RecognitionTask[]>;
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

  private async request<T>(path: string, init: RequestInit = {}, json = true, binaryResponse = false): Promise<T> {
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
      throw new ApiError(message, response.status);
    }
    if (response.status === 204) return undefined as T;
    const contentType = response.headers.get('content-type') || '';
    if (binaryResponse && !contentType.includes('text/html')) return response.blob() as Promise<T>;
    if (!contentType.includes('application/json')) throw new ApiError('请先连接正确的简账服务器');
    return response.json() as Promise<T>;
  }

  health() {
    return this.request<{ status: string; version: string }>('/health');
  }
  async listBooks() {
    const server = this.server;
    const books = await this.request<Book[]>('/books');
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
      if (!supported && changed) throw new ApiError('账本名称已保存，但本机空间不足，无法保存外观与描述');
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
  listAccounts(bookId: string) {
    return this.request<Account[]>(`/books/${bookId}/accounts`);
  }
  createAccount(bookId: string, input: Partial<Account>) {
    return this.request<Account>(`/books/${bookId}/accounts`, { method: 'POST', body: JSON.stringify(input) });
  }
  updateAccount(bookId: string, accountId: string, input: Partial<Account>) {
    return this.request<Account>(`/books/${bookId}/accounts/${accountId}`, { method: 'PATCH', body: JSON.stringify(input) });
  }
  deleteAccount(bookId: string, accountId: string) {
    return this.request<{ ok: true }>(`/books/${bookId}/accounts/${accountId}`, { method: 'DELETE' });
  }
  listRecords(bookId: string, query: RecordQuery = {}) {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, value]) => value && params.set(key, value));
    return this.request<AccountRecord[]>(`/books/${bookId}/records${params.toString() ? `?${params}` : ''}`);
  }
  createRecord(bookId: string, input: RecordInput) {
    return this.request<AccountRecord>(`/books/${bookId}/records`, { method: 'POST', body: JSON.stringify(input) });
  }
  batchRecords(bookId: string, records: RecordInput[]) {
    return this.request<AccountRecord[]>(`/books/${bookId}/records/batch`, {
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
  getSummary(bookId: string, start?: string, end?: string) {
    const params = new URLSearchParams();
    if (start) params.set('start', start);
    if (end) params.set('end', end);
    return this.request<Summary>(`/books/${bookId}/summary${params.toString() ? `?${params}` : ''}`);
  }
  upload(bookId: string, files: File[]) {
    const data = new FormData();
    files.forEach((file) => data.append('files', file));
    return this.request<{ images: string[] }>(`/books/${bookId}/uploads`, { method: 'POST', body: data }, false);
  }
  recognize(bookId: string, files: File[], note: string, images: string[] = []) {
    const data = new FormData();
    files.forEach((file) => data.append('files', file));
    data.append('note', note);
    data.append('images', JSON.stringify(images));
    return this.request<RecognitionTask>(`/books/${bookId}/recognize`, { method: 'POST', body: data }, false);
  }
  listTasks(bookId: string) {
    return this.request<RecognitionTask[]>(`/books/${bookId}/tasks`);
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
    return this.request<{ ok: boolean; message: string; models?: string[] }>('/ai/test', {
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
  openMagpieWeb() {
    return this.request<{ url: string }>('/magpie/web-session', { method: 'POST' });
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

  async imageBlob(image: string): Promise<string> {
    if (this.accessKey && image.startsWith('/api/files/')) {
      const response = await fetch(this.imageUrl(image), { headers: this.headers(false) });
      if (!response.ok) throw new ApiError('图片加载失败', response.status);
      return URL.createObjectURL(await response.blob());
    }
    return this.imageUrl(image);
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
