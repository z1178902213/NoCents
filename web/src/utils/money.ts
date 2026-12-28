const currencySymbols: Record<string, string> = {
  CNY: '¥',
  USD: '$',
  HKD: 'HK$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
};

// Accept a trailing decimal separator while a user edits the fraction.
// The lookahead still requires at least one digit, so '.' and signs alone are invalid.
const decimalPattern = /^([+-])?(?=\d|\.\d)(\d+)?(?:\.(\d*))?$/;

function decimalParts(value: string): { sign: bigint; units: bigint; scale: number } {
  const normalized = value.trim();
  const match = normalized.match(decimalPattern);
  if (!match) throw new Error(`无效金额: ${value}`);
  const fraction = match[3] || '';
  return {
    sign: match[1] === '-' ? -1n : 1n,
    units: BigInt(`${match[2] || '0'}${fraction}`),
    scale: fraction.length,
  };
}

function scaledInteger(value: string, scale: number): bigint {
  const parts = decimalParts(value || '0');
  if (parts.scale > scale) {
    const factor = BigInt(parts.scale - scale);
    return (parts.sign * parts.units) / 10n ** factor;
  }
  return parts.sign * parts.units * 10n ** BigInt(scale - parts.scale);
}

function fromScaledInteger(value: bigint, scale: number): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const raw = absolute.toString().padStart(scale + 1, '0');
  const whole = scale ? raw.slice(0, -scale) : raw;
  const fraction = scale ? raw.slice(-scale).replace(/0+$/, '') : '';
  return `${negative && absolute !== 0n ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

export function sumAmounts(values: (string | null | undefined)[], precisionLimit = 8): string {
  const valid = values.filter((value): value is string => Boolean(value?.trim()));
  if (!valid.length) return '0';
  const scale = Math.min(precisionLimit, Math.max(0, ...valid.map((value) => decimalParts(value).scale)));
  return fromScaledInteger(valid.reduce((sum, value) => sum + scaledInteger(value, scale), 0n), scale);
}

export function subtractAmounts(left: string, right: string): string {
  const raw = (right || '0').trim();
  const negated = `${raw.startsWith('-') ? '' : '-'}${raw.replace(/^[+-]/, '')}`;
  return sumAmounts([left, negated]);
}

// Round the quotient once, to the nearest cent, even for sub-cent inputs.
export function averageAmount(value: string, count: number): string {
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError('份数必须为正整数');
  const { sign, units, scale } = decimalParts(value);
  const divisor = BigInt(count) * 10n ** BigInt(scale);
  const cents = (units * 100n + divisor / 2n) / divisor;
  return fromScaledInteger(sign * cents, 2);
}

// Percentage points to four decimals, rounded half up, including negative returns.
export function percentOf(amount: string, base: string): string {
  const value = decimalParts(amount);
  const basis = decimalParts(base);
  if (!basis.units || basis.sign < 0n) throw new RangeError('本金必须为正数');
  const numerator = value.units * 1000000n * 10n ** BigInt(basis.scale);
  const denominator = basis.units * 10n ** BigInt(value.scale);
  const rounded = (numerator + denominator / 2n) / denominator;
  const digits = rounded.toString().padStart(5, '0');
  return (value.sign < 0n && rounded ? '-' : '') + digits.slice(0, -4) + '.' + digits.slice(-4);
}

export function compareAmounts(left: string, right: string): number {
  const scale = Math.min(8, Math.max(decimalParts(left || '0').scale, decimalParts(right || '0').scale));
  const difference = scaledInteger(left || '0', scale) - scaledInteger(right || '0', scale);
  return difference > 0n ? 1 : difference < 0n ? -1 : 0;
}

export function isPositiveAmount(value: string | null | undefined): boolean {
  if (!value?.trim()) return false;
  try {
    return compareAmounts(value, '0') > 0;
  } catch {
    return false;
  }
}

export function formatMoney(
  value: string | null | undefined,
  currency = 'CNY',
  options: { symbol?: boolean; sign?: boolean; minimumFractionDigits?: number } = {},
): string {
  if (value == null || value.trim() === '') return '待补充';
  const match = value.trim().match(decimalPattern);
  if (!match) return value;
  const whole = (match[2] || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const minimum = options.minimumFractionDigits ?? 2;
  const fraction = (match[3] || '').padEnd(minimum, '0');
  const explicitSign = options.sign && match[1] !== '-' ? '+' : match[1] || '';
  const prefix = options.symbol === false ? '' : currencySymbols[currency] || `${currency} `;
  return `${explicitSign}${prefix}${whole}${fraction ? `.${fraction}` : ''}`;
}

export function numericAmount(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function amountInput(value: string): string {
  return value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');
}

export function newId(): string {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
