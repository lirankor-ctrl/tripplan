// Amount + currency recognition and payment breakdown.
//
// Each amount is classified by the label on its own line (total, deposit,
// paid, balance, refund, taxes, generic price). Approximate conversions
// ("≈ ₪1,200", "approx.") are ignored. Nothing is assumed to be paid unless
// the text says so.

import { detectCurrency } from '../expenses';

export type AmountKind = 'total' | 'deposit' | 'paid' | 'balance' | 'refund' | 'taxes' | 'price';

export interface AmountHit {
  amount: number;
  currency: string | null;
  kind: AmountKind;
  line: string;
}

const SYMBOL = '[₪$€£¥]';
const CODES = 'USD|EUR|GBP|ILS|NIS|CHF|THB|CAD|AUD|JPY|SEK|NOK|DKK|PLN|CZK|HUF|TRY|AED|EGP|JOD|GEL|ISK|INR|CNY|HKD|SGD|MXN|BRL|ZAR|RON|BGN';
const HE_CUR = 'ש["״\']?ח|שקלים|שקל|דולר(?:ים)?|יורו|ליש["״\']?ט';
// Grouped thousands first ("1,234.56", "1.234,56", "1 234"), then plain.
const NUM = '(?:\\d{1,3}(?:[ ,.]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)(?!\\d)';

const AMOUNT_RES: RegExp[] = [
  new RegExp(`(${SYMBOL})\\s?(${NUM})`, 'g'),
  new RegExp(`(${NUM})\\s?(${SYMBOL})`, 'g'),
  new RegExp(`\\b(${CODES})\\s?(${NUM})`, 'g'),
  new RegExp(`(${NUM})\\s?(${CODES})\\b`, 'g'),
  new RegExp(`(${NUM})\\s?(${HE_CUR})`, 'g'),
];

const APPROX = /approx|approximately|estimated|≈|~|בערך|משוער|כ-\s*$/i;

const LABELS: Array<[AmountKind, RegExp]> = [
  ['refund', /refund|refunded|money back|החזר|זיכוי|יוחזר/i],
  ['balance', /balance|remaining|outstanding|amount due|due (?:at|on|upon)|pay(?:able)? (?:at|on|upon)|to be paid|יתרה|נותר לתשלום|לתשלום ב(?:מלון|הגעה|איסוף)|ישולם ב/i],
  ['deposit', /deposit|prepayment|pre-payment|down payment|advance payment|מקדמה|פיקדון|פקדון/i],
  ['paid', /\bpaid\b|amount charged|charged to|payment received|you paid|was charged|שולם|חויב|תשלום שבוצע/i],
  ['taxes', /\btax(?:es)?\b|\bvat\b|\bfees?\b|surcharge|מע["״]?מ|מיסים|מסים|אגרות|היטל/i],
  ['total', /\btotal\b|grand total|amount|סה["״]?כ|סך הכל|סך הכול|מחיר כולל|סכום כולל|סכום לתשלום|לתשלום/i],
  ['price', /price|cost|fare|rate|charge|מחיר|עלות|תעריף|סכום/i],
];

export function parseAmountNumber(raw: string): number | null {
  let s = raw.replace(/\s/g, '');
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // "1,234.56" or "1.234,56": the later separator is the decimal one.
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    // "1,234" → thousands; "12,50" → decimals.
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (lastDot >= 0 && /^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, ''); // "1.234" → thousands
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

function classifyLine(line: string): AmountKind {
  for (const [kind, re] of LABELS) if (re.test(line)) return kind;
  return 'price';
}

export function findAmounts(text: string): AmountHit[] {
  const out: AmountHit[] = [];
  for (const line of text.split('\n')) {
    const taken: Array<[number, number]> = [];
    const kind = classifyLine(line);
    for (const re of AMOUNT_RES) {
      for (const m of line.matchAll(re)) {
        const start = m.index!;
        const end = start + m[0].length;
        if (taken.some(([a, b]) => start < b && end > a)) continue;
        const before = line.slice(Math.max(0, start - 14), start);
        if (APPROX.test(before)) continue;
        const numStr = /\d/.test(m[1]) ? m[1] : m[2];
        const curStr = /\d/.test(m[1]) ? m[2] : m[1];
        const amount = parseAmountNumber(numStr);
        if (amount == null) continue;
        taken.push([start, end]);
        out.push({ amount, currency: detectCurrency(curStr), kind, line });
      }
    }
  }
  return out;
}

export interface PaymentSummary {
  total?: number;
  currency?: string;
  deposit?: number;
  paid?: number;
  balance?: number;
  refund?: number;
  taxes?: number;
  status?: 'paid' | 'partial' | 'unpaid' | 'refunded';
  totalEvidence?: string;
  uncertain?: 'price_unclear' | 'currency_missing';
}

const UNPAID_CUE = /pay (?:at|on|upon) (?:the )?(?:property|hotel|arrival|pick-?up|venue)|payment (?:on|at|upon) (?:arrival|check-?in|pick-?up)|payment (?:is )?due|not (?:yet )?paid|no payment (?:needed|required) (?:today|now)|you(?:'ll| will) pay|לא שולם|התשלום יתבצע|תשלום במקום|תשלום בהגעה/i;
const FULLY_PAID_CUE = /fully paid|paid in full|payment complete|שולם במלואו|התשלום התקבל/i;

function distinct(values: number[]): number[] {
  return [...new Set(values.map(v => v.toFixed(2)))].map(Number);
}

export function summarizePayment(text: string): PaymentSummary {
  const hits = findAmounts(text);
  if (!hits.length) return {};
  const of = (k: AmountKind) => hits.filter(h => h.kind === k);
  const first = (k: AmountKind) => of(k)[0];
  const result: PaymentSummary = {};

  const totals = of('total');
  const prices = of('price');
  let totalHit: AmountHit | undefined;
  if (totals.length) {
    const vals = distinct(totals.map(t => t.amount));
    totalHit = vals.length === 1 ? totals[0] : totals.reduce((a, b) => (b.amount > a.amount ? b : a));
    if (vals.length > 1) result.uncertain = 'price_unclear';
  } else if (prices.length) {
    const vals = distinct(prices.map(p => p.amount));
    totalHit = prices[0];
    if (vals.length > 1) result.uncertain = 'price_unclear';
  }

  const deposit = first('deposit');
  const paid = first('paid');
  const balance = first('balance');
  const refund = first('refund');
  const taxes = first('taxes');
  if (deposit) result.deposit = deposit.amount;
  if (paid) result.paid = paid.amount;
  // "Deposit paid: X" / "מקדמה ששולמה" — the deposit IS the amount paid so far.
  else if (deposit && /paid|charged|שולם|ששולמה|חויב/i.test(deposit.line)) result.paid = deposit.amount;
  if (balance) result.balance = balance.amount;
  if (refund) result.refund = refund.amount;
  if (taxes) result.taxes = taxes.amount;

  if (totalHit) {
    result.total = totalHit.amount;
    result.totalEvidence = totalHit.line;
    result.currency = totalHit.currency ?? undefined;
  } else if (deposit && balance && deposit.currency === balance.currency) {
    // Derived, not stated → always reviewed.
    result.total = Math.round((deposit.amount + balance.amount) * 100) / 100;
    result.currency = deposit.currency ?? undefined;
    result.totalEvidence = `${deposit.line} / ${balance.line}`;
    result.uncertain = 'price_unclear';
  }
  if (result.total != null && !result.currency) {
    // A bare number next to a total label: borrow the currency only if every
    // other amount in the text uses one single currency.
    const curs = new Set(hits.map(h => h.currency).filter(Boolean));
    if (curs.size === 1) result.currency = [...curs][0] as string;
    else result.uncertain = 'currency_missing';
  }

  if (result.refund != null) result.status = 'refunded';
  else if (FULLY_PAID_CUE.test(text) || (result.paid != null && result.total != null && result.paid >= result.total)) result.status = 'paid';
  else if (result.paid != null && result.total != null) result.status = 'partial';
  else if (UNPAID_CUE.test(text)) result.status = 'unpaid';
  return result;
}
