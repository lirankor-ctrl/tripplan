// Pure helpers for the Expenses page. Prices live as TEXT in storage so
// users can write "₪400", "$120", "€80", "free", or even leave them empty.
// The parser is intentionally lenient — it detects a currency (symbol, ISO
// code, or Hebrew word), strips thousand separators, then tries parseFloat.
// Failure isn't an error: the item still gets shown, just excluded from the
// numeric total.

import type { BookingDetails, BookingStatus, PaymentDetails } from './types';

const CURRENCY_SYMBOLS: Record<string, string> = {
  '₪': 'ILS', '$': 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY',
};

// ISO codes and words that map onto one of the symbols above, so "120 USD"
// and "$120" land in the same total. Other ISO codes (CHF, THB, …) are kept
// as their code. Before this, "120 EUR" was summed as shekels.
const CURRENCY_ALIASES: Array<[RegExp, string]> = [
  [/\bILS\b|\bNIS\b|ש["״']?ח|שקל(?:ים)?/i, '₪'],
  [/\bUSD\b|\bUS\$|דולר(?:ים)?/i, '$'],
  [/\bEUR\b|יורו/i, '€'],
  [/\bGBP\b|ליש["״']?ט|פאונד/i, '£'],
  [/\bJPY\b|ין יפני/i, '¥'],
];

const OTHER_ISO = /\b(CHF|THB|CAD|AUD|NZD|SEK|NOK|DKK|PLN|CZK|HUF|RON|BGN|TRY|AED|EGP|JOD|MAD|ZAR|INR|CNY|HKD|SGD|KRW|MXN|BRL|ARS|GEL|ISK|HRK|RSD|VND|IDR|MYR|PHP)\b/;

export interface ParsedPrice {
  raw: string;             // original text the user typed
  amount: number | null;   // parsed number, or null if unparseable
  currency: string | null; // detected currency symbol (₪, $, €...) or ISO code, or null
}

export function detectCurrency(text: string): string | null {
  for (const sym of Object.keys(CURRENCY_SYMBOLS)) {
    if (text.includes(sym)) return sym;
  }
  for (const [re, sym] of CURRENCY_ALIASES) if (re.test(text)) return sym;
  const iso = OTHER_ISO.exec(text.toUpperCase());
  if (iso) return iso[1];
  // Any other ISO 4217 code, in capitals and next to the number ("LKR 5000", "5000 LKR").
  for (const m of text.matchAll(/(?:^|[^A-Za-z])([A-Z]{3}) ?\d|\d ?([A-Z]{3})(?![A-Za-z])/g)) {
    const code = m[1] ?? m[2];
    if (isoCurrencies().has(code)) return code;
  }
  return null;
}

let ISO_SET: Set<string> | null = null;
function isoCurrencies(): Set<string> {
  if (!ISO_SET) {
    try {
      ISO_SET = new Set((Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('currency'));
    } catch {
      ISO_SET = new Set();
    }
  }
  return ISO_SET;
}

export function parsePrice(raw: string | undefined | null): ParsedPrice {
  const text = (raw ?? '').toString().trim();
  if (!text) return { raw: '', amount: null, currency: null };

  const detected = detectCurrency(text);

  // Pull out the number portion: remove anything that isn't a digit, dot, or comma.
  const numericish = text.replace(/[^\d.,-]/g, '').replace(/,/g, '');
  if (!numericish) return { raw: text, amount: null, currency: detected };

  const n = parseFloat(numericish);
  if (!Number.isFinite(n)) return { raw: text, amount: null, currency: detected };
  return { raw: text, amount: n, currency: detected };
}

// Aggregate amounts of the SAME currency. Returns one entry per currency the
// user actually used. Items without a parseable amount are not included.
export function sumByCurrency(parsed: ParsedPrice[]): Array<{ currency: string; total: number }> {
  const buckets = new Map<string, number>();
  for (const p of parsed) {
    if (p.amount == null) continue;
    const key = p.currency ?? '₪'; // bare numbers default to shekel — matches how the app already prefixes ₪.
    buckets.set(key, (buckets.get(key) ?? 0) + p.amount);
  }
  return Array.from(buckets, ([currency, total]) => ({ currency, total }))
    .sort((a, b) => b.total - a.total);
}

export function formatMoney(amount: number, currency: string): string {
  const fixed = Number.isInteger(amount) ? amount.toString() : amount.toFixed(2);
  // ISO codes read better with a space ("CHF 120"); symbols stay attached.
  return currency.length > 1 ? `${currency} ${fixed}` : `${currency}${fixed}`;
}

// Display text for a stored price: values that already carry a currency are
// shown as-is; bare numbers keep the historical ₪ prefix.
export function displayPrice(raw: string | undefined | null): string {
  const text = (raw ?? '').trim();
  if (!text) return '';
  return detectCurrency(text) ? text : `₪${text}`;
}

// ---------- Expense semantics for bookings ----------

export interface ExpenseAmount {
  // Amount that counts toward the trip total (null = not summable).
  parsed: ParsedPrice;
  // Extra facts to show next to the amount.
  paid?: number;
  balance?: number;
  refund?: number;
  note?: string;
  excluded?: boolean;
  // Transparent breakdown lines (Hebrew), e.g. "מחיר ההזמנה €11160 + מס תיירות €48".
  breakdown?: string[];
  // Loyalty points spent — tracked apart from money.
  points?: { amount: number; program?: string };
}

const fmt = (n: number, cur?: string) => formatMoney(Math.round(n * 100) / 100, cur || '');

// What the price consists of and what is deliberately NOT counted.
export function paymentBreakdown(pay: PaymentDetails, opts: { securityDeposit?: boolean } = {}): string[] {
  const cur = pay.currency;
  const out: string[] = [];
  const extras = pay.extras ?? [];
  if (extras.length && pay.total != null) {
    out.push(`מחיר ההזמנה ${fmt(pay.total, cur)} + ${extras.map(e => `${e.label} ${fmt(e.amount, cur)}`).join(' + ')}`);
  }
  if (pay.deposit != null && pay.paid == null) out.push(`מקדמה ${fmt(pay.deposit, cur)}`);
  if (pay.paid != null) out.push(`שולם ${fmt(pay.paid, cur)}`);
  if (pay.balance != null && pay.balance > 0) {
    const local = extras.reduce((s, e) => s + e.amount, 0);
    out.push(`יתרה ${fmt(pay.balance, cur)}${local ? ` + ${fmt(local, cur)} במקום` : ''}`);
  }
  if (pay.points != null) out.push(`+ ${pay.points.toLocaleString('en-US')} נקודות${pay.pointsProgram ? ` ${pay.pointsProgram}` : ''}`);
  if (pay.fareValue != null) out.push(`שווי הכרטיס ${fmt(pay.fareValue, cur)} (לא נספר)`);
  if (pay.securityDeposit != null && opts.securityDeposit !== false) out.push(`פיקדון מוחזר ${fmt(pay.securityDeposit, pay.securityDepositCurrency ?? cur)} (לא נספר)`);
  for (const a of pay.ancillaries ?? []) out.push(`${a.label} ${fmt(a.amount, a.currency ?? cur)} (לא נספר — יש לבדוק)`);
  return out;
}

// One booking → what the Expenses page should count. The booking's `price`
// is always the TOTAL booking cost (never a deposit), stored once:
//   * secondary segments of a multi-segment booking have no price and point
//     at the segment that holds it (details.priceIncludedWith) → not counted;
//   * cancelled bookings count only the non-refunded part when the refund is
//     known, and are excluded (with a note) when it isn't.
export function bookingExpense(
  price: string | undefined,
  details: BookingDetails | undefined,
  status: BookingStatus | undefined,
): ExpenseAmount | null {
  if (!price) return null;
  const parsed = parsePrice(price);
  const pay: PaymentDetails = details?.payment ?? {};
  const breakdown = paymentBreakdown(pay);
  const base: ExpenseAmount = {
    parsed, paid: pay.paid, balance: pay.balance, refund: pay.refund,
    breakdown: breakdown.length ? breakdown : undefined,
    points: pay.points != null ? { amount: pay.points, program: pay.pointsProgram } : undefined,
  };

  if (status === 'cancelled') {
    if (parsed.amount != null && pay.refund != null) {
      const net = Math.max(0, parsed.amount - pay.refund);
      return { ...base, parsed: { ...parsed, amount: net }, note: 'בוטל — מוצג הסכום שלא הוחזר' };
    }
    return { ...base, parsed: { ...parsed, amount: null }, excluded: true, note: 'בוטל — סכום ההחזר לא ידוע, לא נכלל בסך הכל' };
  }
  return base;
}
