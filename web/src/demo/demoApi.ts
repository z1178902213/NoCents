import { isLoan } from '../utils/advanceSummary';
import { flowTitle } from '../utils/recordForm';
import { recordCategories } from '../utils/recordCategories';
import type { BusinessApi } from '../api/client';
import type {
  Account,
  AccountRecord,
  AdvanceInput,
  RepaymentInput,
  Book,
  BookCreate,
  BookPatch,
  RecognitionTask,
  RecordInput,
  RecordQuery,
  Summary,
} from '../types';
import { isDateInRange } from '../utils/date';
import { compareAmounts, newId, subtractAmounts, sumAmounts } from '../utils/money';
import { categoryTotals, filterRecords, netExpense, tagTotals } from '../utils/records';

const STORAGE_KEY = 'jianzhang:demo-data:v1';

interface DemoData {
  books: Book[];
  accounts: Account[];
  records: AccountRecord[];
  tasks: RecognitionTask[];
}

function seedData(): DemoData {
  const bookId = 'demo-book';
  const categories = [
    { id: 'food', name: '餐饮', color: '#e7a23b' },
    { id: 'home', name: '居住', color: '#7086a0' },
    { id: 'clothes', name: '服饰', color: '#9473b8' },
    { id: 'shoes', name: '鞋靴', color: '#9473b8', parent_id: 'clothes' },
    { id: 'transport', name: '交通', color: '#4c91a8' },
    { id: 'daily', name: '日用品', color: '#5e9b79' },
    { id: 'salary', name: '工资', color: '#438067' },
    { id: 'other', name: '其他', color: '#9299a4' },
  ];
  const book: Book = {
    id: bookId,
    name: '示例账本',
    currency: 'CNY',
    categories,
    tags: ['日常', '运动', '餐饮', '通勤'],
    budget: '6000.00',
  };
  const accounts: Account[] = [
    {
      id: 'demo-bank',
      book_id: bookId,
      name: '银行卡',
      type: 'bank',
      currency: 'CNY',
      opening_balance: '15000.00',
      credit_limit: '0',
      balance: '0',
      available_credit: '0',
    },
    {
      id: 'demo-cash',
      book_id: bookId,
      name: '现金',
      type: 'cash',
      currency: 'CNY',
      opening_balance: '500.00',
      credit_limit: '0',
      balance: '0',
      available_credit: '0',
    },
    {
      id: 'demo-credit',
      book_id: bookId,
      name: '信用卡',
      type: 'credit',
      currency: 'CNY',
      opening_balance: '-1200.00',
      credit_limit: '10000.00',
      balance: '0',
      available_credit: '0',
    },
  ];
  const base = { book_id: bookId, currency: 'CNY', to_account_id: null, refund_of: null };
  const records: AccountRecord[] = [
    { ...base, id: 'demo-salary', type: 'income', title: '十一月工资', amount: '12800.00', date: '2026-11-25', account_id: 'demo-bank', category_id: 'salary', tags: [], images: [] },
    { ...base, id: 'demo-meal', type: 'expense', title: '周末聚餐', amount: '1400.00', date: '2026-11-22', account_id: 'demo-bank', category_id: 'food', tags: ['餐饮'], images: [], merchant: '示例餐厅' },
    { ...base, id: 'demo-coffee', type: 'expense', title: '手冲咖啡与甜点', amount: '80.50', date: '2026-11-20', account_id: 'demo-cash', category_id: 'food', tags: ['日常', '餐饮'], images: ['/demo/coffee.jpg'], note: '示例图片仅用于演示' },
    { ...base, id: 'demo-shoes', type: 'expense', title: '运动鞋', amount: '500.00', date: '2026-11-18', account_id: 'demo-credit', category_id: 'shoes', tags: ['日常', '运动'], images: ['/demo/shoes.jpg'], merchant: '示例运动店' },
    { ...base, id: 'demo-clothes', type: 'expense', title: '冬季外套', amount: '300.00', date: '2026-11-15', account_id: 'demo-credit', category_id: 'clothes', tags: ['日常'], images: [] },
    { ...base, id: 'demo-transport', type: 'expense', title: '地铁与打车', amount: '500.00', date: '2026-11-12', account_id: 'demo-bank', category_id: 'transport', tags: ['通勤'], images: [] },
    { ...base, id: 'demo-daily', type: 'expense', title: '家庭日用品', amount: '400.00', date: '2026-11-08', account_id: 'demo-bank', category_id: 'daily', tags: ['日常'], images: [] },
    { ...base, id: 'demo-home', type: 'expense', title: '房租', amount: '1200.00', date: '2026-11-02', account_id: 'demo-bank', category_id: 'home', tags: [], images: [] },
    { ...base, id: 'demo-other', type: 'expense', title: '其他杂项', amount: '300.00', date: '2026-11-01', account_id: 'demo-cash', category_id: 'other', tags: [], images: [] },
  ];
  return { books: [book], accounts, records, tasks: [] };
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

export class DemoApi implements BusinessApi {
  enable() {
    if (!localStorage.getItem(STORAGE_KEY)) this.save(seedData());
    else this.recalculateAccounts();
  }

  clear() {
    localStorage.removeItem(STORAGE_KEY);
  }

  private read(): DemoData {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { books: [], accounts: [], records: [], tasks: [] };
    try {
      return JSON.parse(raw) as DemoData;
    } catch {
      return { books: [], accounts: [], records: [], tasks: [] };
    }
  }

  private save(data: DemoData) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }

  private recalculateAccounts(data = this.read()): DemoData {
    for (const account of data.accounts) {
      const records = data.records.filter((record) => record.book_id === account.book_id);
      let balance = account.opening_balance || '0';
      for (const record of records) {
        if (record.account_id === account.id && record.currency === account.currency) {
          if (record.type === 'income' || record.type === 'refund') balance = sumAmounts([balance, record.amount]);
          if (record.type === 'expense' || record.type === 'transfer') balance = subtractAmounts(balance, record.amount);
        }
        if (record.type === 'transfer' && record.to_account_id === account.id) {
          const incomingAmount = record.to_amount || record.amount;
          if (record.to_amount || record.currency === account.currency) balance = sumAmounts([balance, incomingAmount]);
        }
      }
      account.balance = balance;
      const debt = compareAmounts(balance, '0') < 0 ? balance.replace('-', '') : '0';
      account.available_credit = account.type === 'credit' ? subtractAmounts(account.credit_limit || '0', debt) : '0';
    }
    this.save(data);
    return data;
  }

  async listBooks() {
    return clone(this.read().books);
  }
  async createBook(input: BookCreate) {
    const data = this.read();
    const template = seedData().books[0].categories;
    const categoryIds = new Map(template.map((category) => [category.id, `demo-${newId()}`]));
    const categories = template.map((category) => ({
      ...category,
      id: categoryIds.get(category.id)!,
      parent_id: category.parent_id ? categoryIds.get(category.parent_id)! : null,
    }));
    const book: Book = {
      id: `demo-${newId()}`,
      name: `示例账本 · ${input.name}`,
      currency: input.currency || 'CNY',
      categories,
      tags: ['日常'],
      budget: '0',
      description: input.description || '',
      icon: input.icon || 'book',
      cover_image: input.cover_image || null,
    };
    data.books.push(book);
    this.save(data);
    return clone(book);
  }
  async updateBook(id: string, input: BookPatch) {
    const data = this.read();
    const book = data.books.find((item) => item.id === id);
    if (!book) throw new Error('账本不存在');
    Object.assign(book, input);
    this.save(data);
    return clone(book);
  }
  async deleteBook(id: string) {
    const data = this.read();
    data.books = data.books.filter((item) => item.id !== id);
    data.accounts = data.accounts.filter((item) => item.book_id !== id);
    data.records = data.records.filter((item) => item.book_id !== id);
    data.tasks = data.tasks.filter((item) => item.book_id !== id);
    this.save(data);
    return { ok: true as const };
  }
  async listAccounts(bookId: string) {
    return clone(this.recalculateAccounts().accounts.filter((item) => item.book_id === bookId));
  }
  async createAccount(bookId: string, input: Partial<Account>) {
    const data = this.read();
    const account: Account = {
      id: `demo-${newId()}`,
      book_id: bookId,
      name: input.name || '新账户',
      icon: input.icon || '',
      type: input.type || 'cash',
      currency: input.currency || 'CNY',
      opening_balance: input.opening_balance || '0',
      credit_limit: input.credit_limit || '0',
      balance: input.opening_balance || '0',
      available_credit: '0',
    };
    data.accounts.push(account);
    this.save(data);
    return clone(this.recalculateAccounts().accounts.find((item) => item.id === account.id)!);
  }
  async updateAccount(bookId: string, accountId: string, input: Partial<Account>) {
    const data = this.read();
    const account = data.accounts.find((item) => item.id === accountId && item.book_id === bookId);
    if (!account) throw new Error('账户不存在');
    Object.assign(account, input, { id: accountId, book_id: bookId });
    this.save(data);
    return clone(this.recalculateAccounts().accounts.find((item) => item.id === accountId)!);
  }
  async deleteAccount(bookId: string, accountId: string) {
    const data = this.read();
    if (data.records.some((item) => item.book_id === bookId && (item.account_id === accountId || item.to_account_id === accountId))) {
      throw new Error('账户已有记录，请先处理相关账目');
    }
    data.accounts = data.accounts.filter((item) => !(item.id === accountId && item.book_id === bookId));
    this.save(data);
    return { ok: true as const };
  }
  async listRecords(bookId: string, query: RecordQuery = {}) {
    const data = this.read();
    const book = data.books.find((item) => item.id === bookId);
    return clone(filterRecords([...data.records].reverse(), bookId, query, book?.categories || []));
  }
  async createRecord(bookId: string, input: RecordInput) {
    const created = await this.batchRecords(bookId, [input]);
    return created[0];
  }
  async batchRecords(bookId: string, records: RecordInput[]) {
    const data = this.read();
    if (!data.books.some((item) => item.id === bookId)) throw new Error('账本不存在');
    const created: AccountRecord[] = [];
    for (const input of records) {
      if (!flowTitle(input)) throw new Error('请填写名称');
      if (compareAmounts(input.amount || '0', '0') <= 0) throw new Error('请填写有效金额');
      if (input.type === 'transfer' && (!input.account_id || !input.to_account_id || input.account_id === input.to_account_id)) {
        throw new Error('转账需要两个不同账户');
      }
      if (input.source_id) {
        const previous = data.records.find((item) => item.book_id === bookId && item.source_id === input.source_id);
        if (previous) {
          created.push(previous);
          continue;
        }
      }
      const record: AccountRecord = { ...clone(input), id: input.id || `demo-${newId()}`, book_id: bookId, created_at: new Date().toISOString() };
      if (input.fund_flow) {
        const loan = isLoan(input);
        const kind = loan ? 'payable' : 'receivable';
        const paid = input.fund_flow === 'borrow_spend';
        if (!paid && !data.accounts.some(a => a.id === input.account_id && a.book_id === bookId &&
          a.currency === input.currency && a.type !== 'receivable' && a.type !== 'payable')) throw new Error('请选择收付款账户');
        let system = data.accounts.find(a => a.book_id === bookId && a.type === kind && a.currency === input.currency);
        if (!system) {
          system = { id: newId(), type:kind, name: loan ? '借款' : '垫付', book_id: bookId, currency: input.currency,
            opening_balance:'0', balance:'0', credit_limit:'0', available_credit:'0' };
          data.accounts.push(system);
        }
        record.title = flowTitle(input);
        record.advance_party = input.advance_party?.trim() || '';
        if (!paid) {
          record.type = 'transfer';
          record.meal_kcal = null;
          record.to_account_id = loan ? input.account_id : system.id;
          record.to_amount = input.amount;
          record.advance_original_items = record.items;
          record.items = [];
        }
        if (loan) record.account_id = system.id;
      }
      data.records.push(record);
      created.push(record);
    }
    this.save(data);
    return clone(created);
  }
  async updateRecord(bookId: string, recordId: string, input: Partial<RecordInput>) {
    const data = this.read();
    const record = data.records.find((item) => item.id === recordId && item.book_id === bookId);
    if (!record) throw new Error('记录不存在');
    Object.assign(record, input, { id: recordId, book_id: bookId, created_at: record.created_at });
    this.save(data);
    return clone(record);
  }
  async createAdvance(bookId: string, input: AdvanceInput) {
    const data = this.read();
    const account = data.accounts.find(a => a.book_id === bookId && a.id === input.account_id && a.type !== 'receivable' && a.type !== 'payable');
    const original = data.records.find(r => r.id === input.record_id && r.book_id === bookId);
    const duplicate = data.records.find(r => r.id === input.id && r.book_id === bookId && r.advance_party != null);
    if (duplicate) return clone(duplicate);
    if (!account || (input.record_id && original?.type !== 'expense')) throw new Error('请核对垫付信息');
    if (original && data.records.some(r => r.refund_of === original.id)) throw new Error('请先处理关联退款');
    const own = input.personal_amount || '0';
    const amount = subtractAmounts(input.amount, own);
    if (compareAmounts(own, '0') < 0 || compareAmounts(amount, '0') <= 0) throw new Error('请核对金额');
    let target = data.accounts.find(a => a.book_id === bookId && a.type === 'receivable' && a.currency === account.currency);
    if (!target) {
      target = { ...account, id: newId(), type: 'receivable', name: '垫付待收', balance: '0', opening_balance: '0', credit_limit: '0' };
      data.accounts.push(target);
    }
    const record: AccountRecord = { id: original?.id || input.id, book_id: bookId, type: 'transfer',
      created_at: original ? original.created_at : new Date().toISOString(),
      title: input.title, amount, currency: account.currency, date: original?.date || input.date,
      transaction_time: original ? original.transaction_time : input.transaction_time, tags: original?.tags || [], merchant: original?.merchant,
      account_id: account.id, to_account_id: target.id, advance_party: input.party, images: original?.images || input.images || [],
      note: original?.note || input.note, source_id: original?.source_id };
    if (original) data.records.splice(data.records.indexOf(original), 1);
    data.records.push(record);
    if (compareAmounts(own, '0') > 0) data.records.push({ ...record, type: 'expense', id: newId(), amount: own, created_at: new Date().toISOString(),
      ...recordCategories({ category_id: input.category_id || original?.category_id, additional_category_ids: original?.additional_category_ids }),
      to_account_id: null, advance_party: null, source_id: null });
    if (original?.items?.length) record.advance_original_items = original.items;
    this.save(data);
    return clone(record);
  }
  async repayAdvance(bookId: string, advanceId: string, input: RepaymentInput) {
    const data = this.read();
    const advance = data.records.find(r => r.id === advanceId && r.book_id === bookId && r.advance_party != null);
    const existing = data.records.find(r => r.id === input.id && r.advance_id === advanceId && r.book_id === bookId);
    if (existing) return clone(existing);
    if (!advance || !data.accounts.some(a => a.book_id === bookId && a.id === input.account_id &&
        a.type !== 'receivable' && a.type !== 'payable' && a.currency === advance.currency)) throw new Error('请核对收款账户');
    const paid = sumAmounts(data.records.filter(r => r.advance_id === advanceId).map(r => r.amount));
    if (compareAmounts(input.amount, '0') <= 0 || compareAmounts(input.amount, subtractAmounts(advance.amount, paid)) > 0) throw new Error('请核对收回金额');
    const record: AccountRecord = { ...input, type: 'transfer', book_id: bookId, created_at: new Date().toISOString(), title: (isLoan(advance) ? '还款 · ' : '收回 · ') + advance.title, tags: [],
      fund_flow: isLoan(advance) ? 'repay' : undefined,
      account_id: isLoan(advance) ? input.account_id : advance.to_account_id,
      to_account_id: isLoan(advance) ? advance.account_id : input.account_id, advance_id: advance.id,
      images: input.images || [], currency: advance.currency };
    data.records.push(record);
    this.save(data);
    return clone(record);
  }
  async deleteRecord(bookId: string, recordId: string) {
    const data = this.read();
    if (data.records.some(r => r.book_id === bookId && r.advance_id === recordId)) throw new Error('请先删除关联收回记录');
    const source = data.records.find(row => row.id === recordId && row.book_id === bookId)?.source_id;
    if (source) {
      for (const task of data.tasks) {
        if (task.book_id === bookId) task.result = task.result.filter(row => row.source_id !== source);
      }
    }
    data.records = data.records.filter((item) => !(item.id === recordId && item.book_id === bookId));
    this.save(data);
    return { ok: true as const };
  }
  async getSummary(bookId: string, start?: string, end?: string): Promise<Summary> {
    const data = this.read();
    const book = data.books.find((item) => item.id === bookId);
    if (!book) throw new Error('账本不存在');
    const records = data.records.filter(
      (record) => record.book_id === bookId && record.currency === book.currency && isDateInRange(record.date, { start, end }),
    );
    const income = sumAmounts(records.filter((item) => item.type === 'income').map((item) => item.amount));
    const expense = netExpense(records);
    const trendMap = new Map<string, { date: string; income: string; expense: string }>();
    for (const record of records) {
      const date = record.date.slice(0, 10);
      const point = trendMap.get(date) || { date, income: '0', expense: '0' };
      if (record.type === 'income') point.income = sumAmounts([point.income, record.amount]);
      if (record.type === 'expense') point.expense = sumAmounts([point.expense, record.amount]);
      if (record.type === 'refund') point.expense = subtractAmounts(point.expense, record.amount);
      trendMap.set(date, point);
    }
    const other = new Map<string, { currency: string; income: string; expense: string }>();
    for (const record of data.records.filter((item) => item.book_id === bookId && item.currency !== book.currency && isDateInRange(item.date, { start, end }))) {
      const value = other.get(record.currency) || { currency: record.currency, income: '0', expense: '0' };
      if (record.type === 'income') value.income = sumAmounts([value.income, record.amount]);
      if (record.type === 'expense') value.expense = sumAmounts([value.expense, record.amount]);
      if (record.type === 'refund') value.expense = subtractAmounts(value.expense, record.amount);
      other.set(record.currency, value);
    }
    return clone({
      income,
      expense,
      balance: subtractAmounts(income, expense),
      budget: book.budget || '0',
      budget_remaining: subtractAmounts(book.budget || '0', expense),
      currency: book.currency,
      count: records.length,
      categories: categoryTotals(records, book, data.records).sort((a, b) => compareAmounts(b.amount, a.amount)),
      tags: tagTotals(records, bookId).sort((a, b) => compareAmounts(b.amount, a.amount)),
      trend: [...trendMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
      other_currencies: [...other.values()],
    });
  }
  async upload(_bookId: string, files: File[]) {
    return { images: await Promise.all(files.map(fileToDataUrl)) };
  }
  async recognize(bookId: string, _files: File[], note: string, images: string[] = []) {
    const data = this.read();
    const task: RecognitionTask = {
      id: `demo-${newId()}`,
      book_id: bookId,
      status: 'failed',
      images,
      note,
      result: [],
      error: '示例账本不会模拟 AI 识别。请连接服务器并配置支持图片的模型，或使用手工记账。',
      created_at: new Date().toISOString(),
    };
    data.tasks.unshift(task);
    this.save(data);
    return clone(task);
  }
  async listTasks(bookId: string) {
    return clone(this.read().tasks.filter((item) => item.book_id === bookId));
  }
  async getTask(bookId: string, taskId: string) {
    const task = this.read().tasks.find((item) => item.id === taskId && item.book_id === bookId);
    if (!task) throw new Error('识别任务不存在');
    return clone(task);
  }
  async retryTask(bookId: string, taskId: string) {
    const data = this.read();
    const task = data.tasks.find((item) => item.id === taskId && item.book_id === bookId);
    if (!task) throw new Error('识别任务不存在');
    task.error = '示例账本不提供模拟识别。请切换到真实账本后重试。';
    this.save(data);
    return clone(task);
  }
}

export const demoApi = new DemoApi();
