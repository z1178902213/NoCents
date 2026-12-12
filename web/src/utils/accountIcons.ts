type AccountIconOption = {
  id: string;
  name: string;
  group: string;
  aliases?: string[];
};

export const accountIcons: AccountIconOption[] = [
  { id: 'wechat', name: '微信支付', group: '支付', aliases: ['微信', 'WeChat'] },
  { id: 'alipay', name: '支付宝', group: '支付', aliases: ['Alipay'] },
  { id: 'unionpay', name: '银联', group: '支付', aliases: ['云闪付', 'UnionPay'] },
  { id: 'applepay', name: 'Apple Pay', group: '支付', aliases: ['ApplePay', '苹果支付'] },
  { id: 'paypal', name: 'PayPal', group: '支付', aliases: ['贝宝'] },
  { id: 'googlepay', name: 'Google Pay', group: '支付', aliases: ['GooglePay', '谷歌支付'] },
  { id: 'meituan', name: '美团', group: '支付' },
  { id: 'tiktok', name: '抖音', group: '支付', aliases: ['TikTok'] },
  { id: 'taobao', name: '淘宝', group: '支付' },
  { id: 'yuebao', name: '余额宝', group: '支付' },
  { id: 'huabei', name: '花呗', group: '支付' },
  { id: 'baitiao', name: '京东白条', group: '支付', aliases: ['白条'] },

  { id: 'icbc', name: '工商银行', group: '银行', aliases: ['工行', 'ICBC'] },
  { id: 'abchina', name: '农业银行', group: '银行', aliases: ['农行', 'ABC'] },
  { id: 'boc', name: '中国银行', group: '银行', aliases: ['中行', 'BOC'] },
  { id: 'ccb', name: '建设银行', group: '银行', aliases: ['建行', 'CCB'] },
  { id: 'bankcomm', name: '交通银行', group: '银行', aliases: ['交行', 'BOCOM'] },
  { id: 'psbc', name: '邮储银行', group: '银行', aliases: ['邮储', '邮政储蓄', 'PSBC'] },
  {
    id: 'rcc', name: '农村信用社', group: '银行',
    aliases: [
      '农村信用合作社', '农村信用合作联社', '农信社', '农信银行', '浙江农信', '农信', '农村信用银行',
      '农商行', '农村商业银行', '农商银行', '农商联合银行', '农村合作银行', 'RCC',
    ],
  },
  { id: 'cmbchina', name: '招商银行', group: '银行', aliases: ['招行', '招商', 'CMB'] },
  { id: 'cncb', name: '中信银行', group: '银行', aliases: ['中信', 'CITIC'] },
  { id: 'spd', name: '浦发银行', group: '银行', aliases: ['浦发', '浦东发展银行', 'SPDB'] },
  { id: 'pingan', name: '平安银行', group: '银行', aliases: ['平安信用卡', '平安卡', '平安普卡'] },
  { id: 'hsbc', name: '汇丰银行', group: '银行', aliases: ['汇丰', 'HSBC'] },
  { id: 'qilu', name: '齐鲁银行', group: '银行', aliases: ['齐鲁'] },

  { id: 'bank', name: '银行卡', group: '卡片', aliases: ['借记卡', '储蓄卡'] },
  { id: 'credit', name: '信用卡', group: '卡片', aliases: ['贷记卡'] },
  { id: 'visa', name: 'Visa', group: '卡片' },
  { id: 'mastercard', name: '万事达', group: '卡片', aliases: ['Mastercard'] },
  { id: 'americanexpress', name: '美国运通', group: '卡片', aliases: ['Amex', 'American Express'] },
  { id: 'jcb', name: 'JCB', group: '卡片' },
  { id: 'transit', name: '交通卡', group: '卡片', aliases: ['公交卡', '地铁卡'] },
  { id: 'gift', name: '礼品卡', group: '卡片', aliases: ['购物卡'] },
  { id: 'meal', name: '饭卡', group: '卡片', aliases: ['餐卡'] },

  { id: 'cash', name: '现金', group: '其他' },
  { id: 'wallet', name: '钱包', group: '其他' },
  { id: 'gold', name: '黄金', group: '其他', aliases: ['积存金'] },
  { id: 'savings', name: '储蓄罐', group: '其他', aliases: ['存钱罐'] },
  { id: 'redpacket', name: '红包', group: '其他' },
  { id: 'asset', name: '其他资产', group: '其他' },
];

const iconIds = new Set(accountIcons.map(icon => icon.id));
// “支付宝花呗”优先选产品，“招行 Visa 信用卡”优先选发卡行。
function matchPriority({ id, group }: AccountIconOption) {
  if (['huabei', 'yuebao', 'baitiao'].includes(id)) return 0;
  if (group === '银行') return 1;
  if (group === '支付') return 2;
  if (group === '卡片' && id !== 'credit' && id !== 'bank') return 3;
  return 4;
}

// 英文缩写可以紧跟卡号，但不能是另一个单词的一部分。
const nameMatchers = [...accountIcons]
  .sort((a, b) => matchPriority(a) - matchPriority(b))
  .map(({ id, name, aliases = [] }) => ({
    id,
    patterns: [name, ...aliases].map(key =>
      new RegExp(/^[a-z ]+$/i.test(key) ? `(?:^|[^a-z])${key}(?![a-z])` : key, 'i'),
    ),
  }));

export function resolveAccountIcon(account: { icon?: string | null; name: string; type: string }): string {
  if (account.icon && iconIds.has(account.icon)) return account.icon;
  if (account.type === 'gold') return 'gold';
  const name = account.name.normalize('NFKC');
  const match = nameMatchers.find(({ patterns }) => patterns.some(pattern => pattern.test(name)));
  return match?.id ?? (iconIds.has(account.type) ? account.type : 'asset');
}
