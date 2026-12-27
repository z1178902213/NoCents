import { isPositiveAmount, subtractAmounts } from './money';

export function goldChange(grams: string, price: string, previous?: string) {
  const validGrams = /^\d{1,8}(?:\.\d{0,4})?$/.test(grams);
  const delta = validGrams ? subtractAmounts(grams, previous ?? '0') : '0';
  const actual = delta === '0' ? '' : price.trim();
  const validPrice = !actual || (/^\d{1,8}(?:\.\d{0,2})?$/.test(actual) && isPositiveAmount(actual));
  return {
    delta, validGrams, validPrice,
    data: {
      grams: grams.replace(/\.$/, ''),
      ...(previous !== undefined && { expected_grams: previous }),
      ...(actual && validPrice && { trade_price: actual.replace(/\.$/, '') }),
    },
  };
}

// Work in ten-thousandths of a gram and cents, rounding half up once per trade.
export function goldTradeAmount(delta: string, price: string | null) {
  if (!price) return null;
  const [grams, weight = ''] = delta.replace(/^-/, '').split('.');
  const [yuan, fraction = ''] = price.split('.');
  const total = BigInt(grams + weight.padEnd(4, '0')) * BigInt(yuan + fraction.padEnd(2, '0'));
  const cents = (total + 5000n) / 10000n;
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}
