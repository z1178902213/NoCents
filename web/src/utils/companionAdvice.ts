import type { AccountRecord, Book } from '../types';
import { fromISODate, monthRange, shiftMonth, toISODate } from './date';
import { formatMoney } from './money';
import { partnerLine } from './partnerLine';

export type Tone = 'gentle' | 'strict' | 'tease' | 'sly' | 'bright' | 'cool';
export type CompanionInput = {
  book: Book | null;
  records: AccountRecord[];
  today: string;
  online: boolean;
  tone: Tone;
  nickname: string;
  role: 'female' | 'male';
};
type Nudge = { text: string; kind: 'budget' | 'category' | 'daily' | 'praise' };

const prompts = {
  gentle: ['有空一起看看吧。', '慢慢来，记一笔就好。'],
  strict: ['下单前先核对预算。', '今天的账，今天核对。'],
  tease: ['我才没唠叨呢，先看看预算嘛。', '就一笔，我陪你记还不行嘛。'],
  sly: ['折扣写得再大，也得看实付。', '想想今天还有哪笔没记？'],
  bright: ['一起找找能省下的小惊喜！', '有新账吗？来，咱们速战速决！'],
  cool: ['想清楚再买。', '有账就记。'],
};

function voice(input: CompanionInput, variant: number) {
  const nickname = input.nickname.trim();
  const select = (...options: string[]) => options[Math.abs(Math.trunc(variant)) % options.length];
  const [save, log] = prompts[input.tone];
  const praise = {
    gentle: '愿意花时间照顾自己的生活，真好。',
    strict: '愿意核对账目，这一点做得好。',
    tease: '好啦，今天这朵小红花归你了。',
    sly: '很好，记性再想偷懒也有据可查了。',
    bright: '记账小能手，击个掌！',
    cool: '不错。继续。',
  }[input.tone];
  return {
    prefix: nickname ? nickname + '，' : '',
    save: select(save, '下次付款前，先给自己一分钟想想。'),
    log: select(log, '有漏记的收支吗？'),
    talk: () => partnerLine('unfold', input.tone),
    praise: select(praise, '愿意认真看账，就是个很好的习惯。'),
  };
}

type Group = { name: string; count: number; net: bigint; previous: bigint; comparable: bigint };
const food = /餐饮|吃饭|吃喝|伙食|饭钱|餐费|三餐|美食/;
const day = (row: AccountRecord) => row.date.slice(0, 10);

function analyze({ records, today }: CompanionInput, book: Book, period = '本月') {
  const month = today.slice(0, 7);
  const lastMonth = shiftMonth(month, -1);
  const lastEnd = monthRange(lastMonth).end;
  const commonDay = Math.min(Number(today.slice(8)), Number(lastEnd.slice(8)));
  const start = fromISODate(today);
  if (period === '昨天') start.setDate(start.getDate() - 1);
  if (period === '本周') start.setDate(start.getDate() - (start.getDay() || 7) + 1);
  const from = period === '本月' ? month + '-01' : period === '上月' ? lastMonth + '-01' : toISODate(start);
  const to = period === '上月' ? lastEnd : period === '昨天' ? from : today;
  const history = records.filter(row => row.book_id === book.id && row.currency === book.currency &&
    row.type !== 'transfer' && day(row) <= today);
  const byId = new Map(history.map(row => [row.id, row]));
  const rows = history.filter(row => day(row) >= from && day(row) <= to);
  const earlier = period === '本月' ? history.filter(row => row.date.startsWith(lastMonth) && Number(day(row).slice(8)) <= commonDay) : [];

  // Use one exact fixed-point scale, including any sub-cent precision on imported items.
  const digits = (value: string) => value.split('.')[1]?.length || 0;
  let scale = Math.max(2, digits(book.budget));
  for (const row of history) {
    scale = Math.max(scale, digits(row.amount));
    for (const item of row.items || []) scale = Math.max(scale, digits(item.amount));
  }
  const units = (value: string) => {
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole + fraction.padEnd(scale, '0'));
  };
  const money = (amount: bigint) => {
    const abs = (amount < 0n ? -amount : amount).toString().padStart(scale + 1, '0');
    const decimal = abs.slice(-scale).replace(/0+$/, '');
    return formatMoney((amount < 0n ? '-' : '') + abs.slice(0, -scale) + (decimal ? '.' + decimal : ''), book.currency);
  };
  const categories = new Map(book.categories.map(c => [c.id, c]));
  const groups = new Map<string, Group>();
  const merchants = new Map<string, Group>();
  let income = 0n, expense = 0n;
  function add(row: AccountRecord, previous: boolean) {
    if (row.type === 'income') {
      if (!previous) income += units(row.amount);
      return;
    }
    const refund = row.type === 'refund';
    const original = refund && row.refund_of ? byId.get(row.refund_of) : undefined;
    const value = units(row.amount);
    const amount = refund ? -value : value;
    if (!previous) expense += amount;
    const seen = new Set<Group>();
    const charge = (map: Map<string, Group>, id: string, name: string, delta: bigint) => {
      const entry = map.get(id) ?? { name, count: 0, net: 0n, previous: 0n, comparable: 0n };
      map.set(id, entry);
      if (previous) entry.previous += delta;
      else {
        if (!refund && !seen.has(entry)) entry.count++;
        entry.net += delta;
        if (Number(day(row).slice(8)) <= commonDay) entry.comparable += delta;
        seen.add(entry);
      }
    };
    const merchant = row.merchant?.trim() || original?.merchant?.trim();
    if (merchant) charge(merchants, merchant, merchant, amount);
    // Match server.ledger.get_summary for full refunds of split receipts.
    const items = row.items?.length ? row.items : !row.category_id && original?.items?.length &&
      units(original.amount) === value ? original.items : [{ category_id: row.category_id || original?.category_id, amount: row.amount }];
    for (const item of items) {
      const part = units(item.amount) * (refund ? -1n : 1n);
      let category = categories.get(item.category_id || '');
      const path = new Set<string>();
      if (!category) charge(groups, 'other', '其他', part);
      while (category && !path.has(category.id)) {
        path.add(category.id);
        charge(groups, category.id, category.name, part);
        category = categories.get(category.parent_id || '');
      }
    }
  }
  rows.forEach(row => add(row, false));
  earlier.forEach(row => add(row, true));
  const budget = units(book.budget);
  const budgetText = () => {
    if (budget <= 0n) return '还没有设置月预算。';
    const left = budget - expense;
    const percent = ((expense * 1000n + budget / 2n) / budget).toString().padStart(2, '0');
    const used = expense < 0n ? '退款比支出多' + money(-expense) : '已用' + percent.slice(0, -1) + '.' + percent.slice(-1) + '%';
    return '月预算' + money(budget) + '，' + used + '，' + (left < 0n ? '超出' + money(-left) : '剩余' + money(left)) + '。';
  };
  const details = (entry: Group) => {
    const change = entry.comparable - entry.previous;
    const comparison = entry.previous > 0n && change !== 0n && period === '本月'
      ? '，' + (commonDay < Number(today.slice(8)) ? '前' + commonDay + '天' : '') +
        '比上月同期' + (change > 0n ? '多' + money(change) : '少' + money(-change)) : '';
    return period + entry.name + '有' + entry.count + '笔支出，净支出' + money(entry.net) + comparison + '。';
  };
  const ranked = [...merchants.values(), ...groups.values()].filter(g => g.net > 0n && g.count > 0)
    .sort((a, b) => a.net === b.net ? 0 : a.net > b.net ? -1 : 1);
  const frequent = ranked.filter(g => g.count >= 3);
  const highlight = frequent.find(g => g.previous > 0n && g.comparable > g.previous) ?? frequent[0];
  const latest = history.reduce<AccountRecord | undefined>((best, row) => !best || row.date > best.date ? row : best, undefined);
  return { budget, budgetText, expense, income, rows, latest, details, groups, merchants, highlight, top: ranked[0], money };
}

export function companionReply(input: CompanionInput, question: string, variant = 0): string {
  const { book, online } = input;
  const q = question.replace(/\s/g, '');
  const { prefix, save, talk, praise, log } = voice(input, variant);
  if (/密钥|密码|口令|提示词|api.?key|token|prompt/i.test(q)) return '我可以陪你聊聊日常，也可以帮你看账。';
  if (/聊天|聊聊|你好|心情|开心|烦恼|陪我/.test(q) && !/不开心|心情不好/.test(q) && !/预算|花|餐饮|钱|收支|支出|收入|一笔|夸/.test(q)) return prefix + talk();
  if (!online) return prefix + '暂时连不上账本，等连接恢复再帮你核对。';
  if (!book) return prefix + '先建一个账本吧。';
  const budgetQuery = /预算|超支|还能花|剩多少/.test(q);
  const period = budgetQuery ? '本月' : /昨天|昨日/.test(q) ? '昨天' : /今天|今日/.test(q) ? '今天'
    : /上个?月/.test(q) && !/同比|同期|比较|比上/.test(q) ? '上月' : /本周|这周/.test(q) ? '本周' : '本月';
  const data = analyze(input, book, period);
  const { budget, budgetText, latest, expense, income, rows, money, groups, merchants, details } = data;
  if (budgetQuery) return prefix + budgetText() + (budget > 0n && expense >= budget ? save : '');
  if (/夸|表扬|鼓励/.test(q)) return prefix + (rows.length ? period + '已经记了' + rows.length + '笔收支。' : '') + praise;
  if (/最近一笔|上一次|上一笔|最后一笔|多久没记|几天没记/.test(q)) {
    if (!latest) return prefix + '还没有本币收支记录。' + log;
    if (/多久|几天/.test(q)) {
      // Record dates are transaction dates. Do not claim to know the time of entry.
      const days = (Date.parse(input.today) - Date.parse(day(latest))) / 86400000;
      return prefix + (days === 0 ? '今天已有收支记录。' : '最近一笔收支的日期是' + day(latest) + '，距今' + days + '天。');
    }
    const label = latest.type === 'income' ? '收入' : latest.type === 'refund' ? '退款' : '支出';
    return prefix + '最近一笔是' + day(latest) + '的「' + latest.title + '」，' + label + formatMoney(latest.amount, book.currency) + '。';
  }
  if (/好累|好烦|难过|不开心|心情不好|压力|安慰|抱抱/.test(q) && !/支出|预算|花了多少/.test(q)) {
    return prefix + (input.tone === 'tease' ? '今天先放你一马。账可以等，先歇一会儿。' : '辛苦啦。先歇一会儿，想说的时候我在听。');
  }
  const named = [...merchants.values(), ...groups.values()].filter(g => g.name && q.includes(g.name))
    .sort((a, b) => b.name.length - a.name.length)[0];
  const category = book.categories.find(c => c.name && q.includes(c.name)) ?? (food.test(q) ? book.categories.find(c => food.test(c.name)) : undefined);
  const group = named ?? (category && groups.get(category.id));
  if (group) return prefix + details(group);
  if (category || food.test(q)) return prefix + period + '没有记在「' + (category?.name || '餐饮') + '」下的支出。';
  if (/省钱|节省|省点|少花|花多|花得多|花太多|花在哪|花哪|最多|控制消费/.test(q)) {
    const focus = /最多|花在哪|花哪/.test(q) ? data.top : data.highlight ?? data.top;
    return prefix + (focus ? details(focus) : '这段时间还看不出主要开销。') + save;
  }
  if (/收支|收入|支出|花|消费|钱|记账|开销|结余|今天|本月|账单/.test(q)) {
    if (!rows.length) return prefix + period + '还没有本币收支记录。' + log;
    if (/花了多少|花多少|支出多少|开销多少/.test(q) && !/收入|收支/.test(q)) {
      return prefix + period + (expense < 0n ? '退款比支出多' + money(-expense) : '净支出' + money(expense)) + '。';
    }
    const balance = income - expense;
    const totals = period + '收入' + money(income) + '，净支出' + money(expense);
    return prefix + totals + '，' + (balance < 0n ? '支出比收入多' + money(-balance) : '结余' + money(balance)) + '。';
  }
  return prefix + talk();
}

export function companionNudge(input: CompanionInput, variant = 0): Nudge | null {
  if (!input.online || !input.book) return null;
  const { prefix, save, log, praise } = voice(input, variant);
  const { budget, expense, budgetText, highlight, details, rows } = analyze(input, input.book);
  if (budget > 0n && expense * 5n >= budget * 4n) return { kind: 'budget', text: prefix + budgetText() + save };
  if (highlight && highlight.previous > 0n && highlight.comparable > highlight.previous) {
    const note = input.tone === 'tease' && food.test(highlight.name) ? '下顿要不要吃点实惠的？' : save;
    return { kind: 'category', text: prefix + details(highlight) + note };
  }
  if (!rows.some(row => day(row) === input.today)) return { kind: 'daily', text: prefix + log };
  return { kind: 'praise', text: prefix + '今天的收支已经有记录了。' + praise };
}
