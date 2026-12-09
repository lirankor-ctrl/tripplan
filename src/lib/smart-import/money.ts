// Amount + currency recognition and payment breakdown.
//
// Every amount is classified by its own label (the text before it on the
// line, or the label line just above it) and by the section it sits in
// (sections.ts). The rules keep apart what must never be mixed:
//   * the booking total vs. its components (rental, protection, fees);
//   * mandatory charges paid locally (visitor's tax) — added to the cost;
//   * refundable deposit holds — never a cost;
//   * cancellation penalties — never a cost unless the booking is cancelled;
//   * per-night / per-person rates — never a total;
//   * loyalty points paid together with cash — the cash is the cost, the
//     fare shown on the ticket is only its valuation;
//   * ancillary documents (EMD) — reported, never silently added.
// Approximate conversions ("≈ ₪1,200") are ignored. Nothing is assumed to be
// paid unless the text says so.

import { detectCurrency } from '../expenses';
import { lineSections, type SectionKind } from './sections';

export type AmountKind =
  | 'total' | 'deposit' | 'paid' | 'balance' | 'refund' | 'taxes' | 'price'
  | 'extra' | 'hold' | 'penalty' | 'rate' | 'ancillary' | 'points_cash';

export interface AmountHit {
  amount: number;
  currency: string | null;
  kind: AmountKind;
  line: string;
  label: string;
  section: SectionKind;
}

const SYMBOL = '[₪$€£¥]';
const CODES = 'USD|EUR|GBP|ILS|NIS|CHF|THB|CAD|AUD|JPY|SEK|NOK|DKK|PLN|CZK|HUF|TRY|AED|EGP|JOD|GEL|ISK|INR|CNY|HKD|SGD|MXN|BRL|ZAR|RON|BGN';
const HE_CUR = 'ש["״\']?ח|שקלים|שקל|דולר(?:ים)?|יורו|ליש["״\']?ט';
// Grouped thousands first ("1,234.56", "1.234,56", "1 234", Swiss "1'360.87"), then plain.
const NUM = "(?:\\d{1,3}(?:[ ,.']\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)(?!\\d)";

const AMOUNT_RES: RegExp[] = [
  new RegExp(`(${SYMBOL})\\s?(${NUM})`, 'g'),
  new RegExp(`(${NUM})\\s?(${SYMBOL})`, 'g'),
  new RegExp(`\\b(${CODES})\\s?(${NUM})`, 'g'),
  // "usd1252.60" — lower-case codes only when glued to the number.
  new RegExp(`\\b(${CODES})(?=\\d)(${NUM})`, 'gi'),
  new RegExp(`(${NUM})\\s?(${CODES})\\b`, 'g'),
  new RegExp(`(${NUM})\\s?(${HE_CUR})`, 'g'),
];

const APPROX = /approx|approximately|estimated|≈|~|בערך|משוער|כ-\s*$/i;
const PER_UNIT = /\bper (?:person|night|day|adult|child|pax|guest|room|week)\b|\/\s?(?:night|day|person|pax)\b|\ba night\b|\bnightly\b|ללילה|לאדם|ליום|לזוג/i;
const HOLD_CUE = /refundable deposit|security deposit|deposit (?:is |will be )?(?:held|blocked)|(?:held|hold|blocked) on your (?:credit )?card|not a charge|pre-?authori[sz]ation|פיקדון ביטחון|ערבון|מסגרת אשראי/i;
const POINTS_RE = /(\d{1,3}(?:[,.' ]\d{3})+|\d+)\s*(?:([A-Za-z][A-Za-z-]{1,20})\s+)?(points|miles|pts|avios)\b|(\d{1,3}(?:[,.' ]\d{3})+|\d+)\s*(נקודות|מיילים)(?:\s+([֐-׿]{2,20}))?/i;
const DATE_ONLY = /^\s*(?:\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}\s*[A-Za-z]{3,9}\.?\s*\d{2,4})\s*$/;

const LABELS: Array<[AmountKind, RegExp]> = [
  ['refund', /refund|refunded|money back|החזר|זיכוי|יוחזר/i],
  ['balance', /balance|remaining|outstanding|amount due|due (?:at|on|upon)|pay(?:able)? (?:at|on|upon)|to be paid|יתרה|נותר לתשלום|לתשלום ב(?:מלון|הגעה|איסוף)|ישולם ב/i],
  ['deposit', /deposit|prepayment|pre-payment|down payment|advance payment|מקדמה|פיקדון|פקדון/i],
  ['paid', /\bpaid\b|amount charged|charged to|payment received|you paid|was charged|שולם|חויב|תשלום שבוצע/i],
  ['taxes', /\btax(?:es)?\b|\bvat\b|\bfees?\b|surcharge|מע["״]?מ|מיסים|מסים|אגרות|היטל/i],
  ['total', /\btotal\b|grand total|amount|סה["״]?כ|סך הכל|סך הכול|מחיר כולל|סכום כולל|סכום לתשלום|לתשלום/i],
  ['price', /price|cost|fare|rate|charge|מחיר|עלות|תעריף|סכום/i],
];
const TOTAL_FIRST = /^(?:grand |final |order |booking |trip )?total\b|^(?:סה["״]?כ|סך הכל|סך הכול|מחיר כולל|סכום כולל)/i;

export function parseAmountNumber(raw: string): number | null {
  let s = raw.replace(/[\s']/g, '');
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

function byLabel(label: string): AmountKind {
  if (TOTAL_FIRST.test(label)) {
    if (/^total (?:tax|taxes|fees|vat)\b/i.test(label)) return 'taxes';
    if (/^total (?:paid|charged)\b/i.test(label)) return 'paid';
    if (/^total (?:due|outstanding|remaining)\b/i.test(label)) return 'balance';
    return 'total';
  }
  for (const [kind, re] of LABELS) if (re.test(label)) return kind;
  return 'price';
}

interface Match { start: number; end: number; amount: number; currency: string | null }

function amountsInLine(line: string): Match[] {
  const out: Match[] = [];
  for (const re of AMOUNT_RES) {
    for (const m of line.matchAll(re)) {
      const start = m.index!;
      const end = start + m[0].length;
      if (out.some(o => start < o.end && end > o.start)) continue;
      if (APPROX.test(line.slice(Math.max(0, start - 14), start))) continue;
      const numStr = /\d/.test(m[1]) ? m[1] : m[2];
      const curStr = /\d/.test(m[1]) ? m[2] : m[1];
      const amount = parseAmountNumber(numStr);
      if (amount == null) continue;
      out.push({ start, end, amount, currency: detectCurrency(curStr.toUpperCase()) ?? detectCurrency(curStr) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

function labelText(s: string): string {
  return s.replace(new RegExp(`${SYMBOL}|\\b(?:${CODES})\\b`, 'gi'), ' ')
    .replace(/[\t:：|•*]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const SECTION_KIND: Partial<Record<SectionKind, AmountKind>> = {
  cancellation: 'penalty', hold: 'hold', ancillary: 'ancillary', onsite_extra: 'extra',
};

export function findAmounts(text: string): AmountHit[] {
  const lines = text.split('\n');
  const sections = lineSections(lines);
  const out: AmountHit[] = [];
  lines.forEach((line, i) => {
    const matches = amountsInLine(line);
    if (!matches.length) return;
    const pointsLine = POINTS_RE.test(line);
    for (const m of matches) {
      let label = labelText(line.slice(0, m.start));
      const prevHit = out[out.length - 1];
      if (!/[A-Za-z֐-׿]{2}/.test(label) && prevHit && lines[i - 1] === prevHit.line
        && (prevHit.kind === 'taxes' || prevHit.kind === 'extra')) {
        // Continuation row of a multi-line breakdown ("Taxes: USD 8.00AP / USD 37.68IL").
        out.push({ ...prevHit, amount: m.amount, currency: m.currency, line });
        continue;
      }
      if (!/[A-Za-z֐-׿]{2}/.test(label)) {
        // Value on its own line: the label is the nearest text line above.
        for (let j = i - 1; j >= Math.max(0, i - 2); j--) {
          const prev = lines[j].trim();
          if (!prev) continue;
          if (DATE_ONLY.test(prev)) { label = '__date__'; break; }
          if (amountsInLine(prev).length) continue;
          label = labelText(prev);
          break;
        }
      }
      let kind: AmountKind;
      const section = sections[i];
      if (label === '__date__') { kind = 'rate'; label = ''; }
      else if (PER_UNIT.test(line)) kind = 'rate';
      else if (SECTION_KIND[section]) kind = SECTION_KIND[section]!;
      else if (HOLD_CUE.test(line)) kind = 'hold';
      else if (pointsLine) kind = 'points_cash';
      else kind = byLabel(label || line);
      out.push({ amount: m.amount, currency: m.currency, kind, line, label, section });
    }
  });
  return out;
}

export interface ChargeLine { label: string; amount: number; currency?: string }

export interface PaymentSummary {
  total?: number;
  currency?: string;
  deposit?: number;
  paid?: number;
  balance?: number;
  refund?: number;
  taxes?: number;
  extras: ChargeLine[];         // mandatory, paid locally, added to the cost
  securityDeposit?: ChargeLine; // refundable hold — never a cost
  points?: number;
  pointsProgram?: string;
  fareValue?: number;           // ticket valuation when paid with points
  ancillaries: ChargeLine[];    // separate service documents — not added
  status?: 'paid' | 'partial' | 'unpaid' | 'refunded';
  totalEvidence?: string;
  uncertain?: 'price_unclear' | 'currency_missing' | 'payment_unclear';
  reviewNotes: string[];        // Hebrew, why the payment needs confirmation
}

const UNPAID_CUE = /pay (?:at|on|upon) (?:the )?(?:property|hotel|arrival|pick-?up|venue)|payment (?:on|at|upon) (?:arrival|check-?in|pick-?up)|payment (?:is )?due|not (?:yet )?paid|no payment (?:needed|required) (?:today|now)|you(?:'ll| will) pay|לא שולם|התשלום יתבצע|תשלום במקום|תשלום בהגעה/i;
const FULLY_PAID_CUE = /fully paid|paid in full|payment complete|שולם במלואו|התשלום התקבל/i;

function distinct(values: number[]): number[] {
  return [...new Set(values.map(v => v.toFixed(2)))].map(Number);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function cleanLabel(label: string, fallback: string): string {
  const l = label.replace(/\b\d+(?:[.,]\d+)?\b.*$/, '').replace(/[()]/g, '').trim();
  return (l || fallback).slice(0, 60);
}

function pointsOf(text: string): { points: number; program?: string } | null {
  const m = POINTS_RE.exec(text);
  if (!m) return null;
  const raw = m[1] ?? m[4];
  const points = Number(raw.replace(/[,.' ]/g, ''));
  if (!Number.isFinite(points) || points <= 0) return null;
  const prog = m[2] ?? m[6];
  const program = prog && !/^(?:reward|bonus|loyalty|award)$/i.test(prog)
    ? prog.charAt(0).toUpperCase() + prog.slice(1).toLowerCase() : undefined;
  return { points, program };
}

export function summarizePayment(text: string): PaymentSummary {
  const hits = findAmounts(text);
  const result: PaymentSummary = { extras: [], ancillaries: [], reviewNotes: [] };
  if (!hits.length) return result;
  const of = (k: AmountKind) => hits.filter(h => h.kind === k);
  const first = (k: AmountKind) => of(k)[0];
  const flag = (u: NonNullable<PaymentSummary['uncertain']>, note?: string) => {
    if (result.uncertain !== 'price_unclear') result.uncertain = u;
    if (note) result.reviewNotes.push(note);
  };

  // --- Main total ---
  const totals = of('total');
  const prices = of('price');
  const cashWithPoints = first('points_cash');
  let totalHit: AmountHit | undefined;
  if (cashWithPoints) {
    totalHit = cashWithPoints;
    const pts = pointsOf(cashWithPoints.line);
    if (pts) { result.points = pts.points; result.pointsProgram = pts.program; }
    const valuation = totals.length ? totals.reduce((a, b) => (b.amount > a.amount ? b : a)) : undefined;
    if (valuation && valuation.amount !== cashWithPoints.amount) result.fareValue = valuation.amount;
    flag('payment_unclear', 'שולם בשילוב נקודות ומזומן — ההוצאה היא החלק ששולם במזומן; יש לאשר');
  } else if (totals.length) {
    const vals = distinct(totals.map(t => t.amount));
    if (vals.length === 1) totalHit = totals[0];
    else {
      const explicit = totals.filter(t => /grand|incl|final|סה["״]?כ לתשלום/i.test(t.label));
      totalHit = explicit.length === 1 ? explicit[0] : totals.reduce((a, b) => (b.amount > a.amount ? b : a));
      if (explicit.length !== 1) flag('price_unclear');
    }
  } else if (prices.length) {
    totalHit = prices[0];
    if (distinct(prices.map(p => p.amount)).length > 1) flag('price_unclear');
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
  } else if (paid && !balance && !deposit && /\btotal\b|\bin full\b|\bamount paid\b|סה["״]?כ|שולם במלואו/i.test(paid.label || paid.line)) {
    // "Total paid: CHF 32.00" with nothing left to pay: that IS the price.
    result.total = paid.amount;
    result.currency = paid.currency ?? undefined;
    result.totalEvidence = paid.line;
  } else if (deposit && balance && deposit.currency === balance.currency) {
    // Derived, not stated → always reviewed.
    result.total = round2(deposit.amount + balance.amount);
    result.currency = deposit.currency ?? undefined;
    result.totalEvidence = `${deposit.line} / ${balance.line}`;
    flag('price_unclear');
  }
  if (result.total != null && !result.currency) {
    // A bare number next to a total label: borrow the currency only if every
    // other amount in the text uses one single currency.
    const curs = new Set(hits.map(h => h.currency).filter(Boolean));
    if (curs.size === 1) result.currency = [...curs][0] as string;
    else result.uncertain = 'currency_missing';
  }

  // Prepayment + balance must add up to the total; otherwise ask.
  if (result.total != null && result.deposit != null && result.balance != null
    && Math.abs(result.deposit + result.balance - result.total) > 0.01) {
    flag('price_unclear', 'המקדמה והיתרה אינן מסתכמות למחיר הכולל');
  }

  // --- Mandatory local charges (visitor's tax …) ---
  for (const h of of('extra')) {
    result.extras.push({ label: cleanLabel(h.label, 'חיוב נוסף'), amount: h.amount, currency: h.currency ?? undefined });
  }
  if (result.extras.some(e => e.currency && result.currency && e.currency !== result.currency)) {
    flag('payment_unclear', 'חיוב נוסף במטבע שונה מהמחיר — לא חושב בסכום');
  }

  // --- Refundable hold ---
  const hold = first('hold');
  if (hold) result.securityDeposit = { label: 'פיקדון (מוחזר)', amount: hold.amount, currency: hold.currency ?? undefined };

  // --- Ancillary documents (EMD) ---
  const anc = of('ancillary');
  if (anc.length) {
    const ancTotal = anc.find(a => /total/i.test(a.label)) ?? anc.reduce((a, b) => (b.amount > a.amount ? b : a));
    result.ancillaries.push({ label: 'שירות נלווה', amount: ancTotal.amount, currency: ancTotal.currency ?? undefined });
    flag('payment_unclear', 'נמצא תשלום נפרד לשירות נלווה — לא נוסף להוצאה; יש לאשר אם הוא כלול');
  }

  if (result.refund != null) result.status = 'refunded';
  else if (FULLY_PAID_CUE.test(text) || (result.paid != null && result.total != null && result.paid >= result.total)) result.status = 'paid';
  else if (result.paid != null && result.total != null) result.status = 'partial';
  else if (UNPAID_CUE.test(text)) result.status = 'unpaid';
  return result;
}
