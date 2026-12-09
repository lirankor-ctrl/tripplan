// Currency codes and display formatting for converted amounts.
// Prices are stored with a symbol ("€11208") or an ISO code ("CHF 1360.87");
// conversion works with ISO 4217 codes only.

const SYMBOL_TO_ISO: Record<string, string> = { '₪': 'ILS', $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY' };
const ISO_TO_SYMBOL: Record<string, string> = { ILS: '₪', USD: '$', EUR: '€', GBP: '£', JPY: '¥' };

export const DEFAULT_DISPLAY_CURRENCY = 'ILS';

// Always offered in the selector (plus every currency the trip uses).
export const COMMON_CURRENCIES = ['ILS', 'USD', 'EUR', 'CHF', 'GBP', 'JPY', 'THB'];

export const CURRENCY_NAMES_HE: Record<string, string> = {
  ILS: 'שקל', USD: 'דולר', EUR: 'יורו', CHF: 'פרנק שווייצרי', GBP: 'לירה שטרלינג', JPY: 'ין יפני', THB: 'באט תאילנדי',
  VND: 'דונג וייטנאמי', CAD: 'דולר קנדי', AUD: 'דולר אוסטרלי', TRY: 'לירה טורקית', CZK: 'קורונה צ׳כית',
  HUF: 'פורינט', PLN: 'זלוטי', AED: 'דירהם', EGP: 'לירה מצרית', JOD: 'דינר ירדני', SEK: 'קורונה שוודית',
  NOK: 'קורונה נורווגית', DKK: 'קורונה דנית', CNY: 'יואן', INR: 'רופי', GEL: 'לארי', MXN: 'פסו מקסיקני',
};

// "€" → "EUR", "chf" → "CHF"; a missing currency is the app's historical ₪.
export function toIsoCode(currency: string | null | undefined): string | null {
  if (!currency) return DEFAULT_DISPLAY_CURRENCY;
  const c = currency.trim();
  if (SYMBOL_TO_ISO[c]) return SYMBOL_TO_ISO[c];
  return /^[A-Za-z]{3}$/.test(c) ? c.toUpperCase() : null;
}

export function fractionDigits(code: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

// Rounds to the currency's minor unit (cents; whole yen/dong).
export function roundMoney(amount: number, code: string): number {
  const f = 10 ** fractionDigits(code);
  return Math.round((amount + Number.EPSILON) * f) / f;
}

// "₪41,234.50", "CHF 1,360.87", "¥120,000". Grouped digits, LTR-safe.
export function formatCurrency(amount: number, code: string): string {
  const digits = fractionDigits(code);
  const rounded = roundMoney(amount, code);
  const whole = Number.isInteger(rounded);
  const n = rounded.toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : digits, maximumFractionDigits: digits });
  const sym = ISO_TO_SYMBOL[code];
  return sym ? `${sym}${n}` : `${code} ${n}`;
}
