import type { Account, AccountRecord, Book, RecordInput } from '../types';
import { localMinute } from './transactionTime';
import { fromISODate, toISODate } from './date';
import { matchReceiptAccount } from './receiptAccounts';
import { compareAmounts } from './money';

export interface PaymentDraft {
  id: string;
  at: number;
  transactionTime?: string;
  transactionDay?: string;
  amount: string;
  source: string;
  merchant: string;
  account: string;
  type: 'expense' | 'refund';
  sample: boolean;
}
type Suggestion = Pick<RecordInput, 'title' | 'category_id' | 'additional_category_ids' | 'tags'>;

const categories: [RegExp, string[]][] = [
  [/咖啡|奶茶|茶饮|瑞幸|星巴克|喜茶/, ['咖啡茶饮', '餐饮']],
  [/外卖/, ['外卖', '餐饮']],
  [/餐|小吃|快餐|面馆|火锅|饭店|汉堡|麦当劳|肯德基|食堂/, ['餐饮']],
  [/超市|便利|生鲜|菜场/, ['商超便利', '购物']],
  [/地铁|轨道交通/, ['地铁轻轨', '交通']],
  [/打车|滴滴|出租车|网约车/, ['网约车', '交通']],
  [/停车/, ['停车费', '交通']],
  [/药房|药店|医院/, ['医疗']],
  [/话费|中国联通|中国移动|中国电信/, ['手机话费', '通信话费']],
];

// Limit the optional model call to the same three fields validated on the server.
export function paymentHint(draft: PaymentDraft) {
  // Older drafts can contain a payment suffix in the merchant label.
  const label = draft.merchant.normalize('NFKC').replace(/[\s\p{Cf}]/gu, '');
  const sensitive = /\d{4}|\d+[.:]\d+|\d元|¥|人民币|验证码|校验码|动态码|口令|密码|卡号|尾号|余额|https?:\/\/|@/i;
  const merchant = sensitive.test(label) || /[\r\n]/.test(draft.merchant) ? '' : draft.merchant;
  return { source: draft.source, merchant, type: draft.type };
}

export function paymentPreset(draft: PaymentDraft, book: Book, accounts: Account[], records: AccountRecord[], ai?: Suggestion) {
  const account = draft.account && matchReceiptAccount(accounts, draft.account, 'CNY');
  const arrival = new Date(draft.at);
  const day = draft.transactionDay;
  const validDay = day && /^\d{4}-\d{2}-\d{2}$/.test(day) && toISODate(fromISODate(day)) === day && day <= toISODate(arrival);
  const hasTime = draft.transactionTime && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(draft.transactionTime) && (!day || validDay);
  const date = hasTime && validDay ? day : toISODate(arrival);
  const merchant = draft.merchant;
  const valid = new Set(book.categories.map(item => item.id));
  const previous = merchant ? records.filter(r => r.book_id === book.id && r.merchant === merchant && r.type === draft.type
    && r.currency === 'CNY' && r.category_id && valid.has(r.category_id)) : [];
  const learned = previous.length && previous.every(r => r.category_id === previous[0].category_id) ? previous[0] : undefined;
  const labels = draft.type === 'expense' ? categories.find(([pattern]) => pattern.test(merchant))?.[1] : [];
  const local = labels?.map(label => book.categories.find(c => c.name === label)?.id).find(Boolean);
  const category = ai?.category_id && valid.has(ai.category_id) ? ai.category_id : learned?.category_id || local || null;
  const fallback = draft.type === 'refund' ? '退款' : '消费';
  const preset: Partial<RecordInput> = {
    id: draft.id, type: draft.type, currency: 'CNY', amount: draft.amount, date, transaction_time: hasTime ? draft.transactionTime : localMinute(arrival), merchant,
    title: ai?.title?.trim() || (merchant ? merchant + (draft.type === 'refund' ? '退款' : '') : draft.source + fallback),
    account_id: account ? account.id : null, category_id: category,
    additional_category_ids: [...new Set(ai?.additional_category_ids ?? [])].filter(id => id !== category && valid.has(id)),
    tags: [...new Set(ai?.tags ?? [])].filter(tag => book.tags.includes(tag)),
  };
  const possibleDuplicate = records.some(r => r.book_id === book.id && r.type === draft.type && r.currency === 'CNY'
    && r.date.slice(0, 10) === date && compareAmounts(r.amount, draft.amount) === 0
    && (!merchant || !r.merchant || r.merchant === merchant));
  return { preset, possibleDuplicate };
}
