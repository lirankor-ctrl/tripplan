import type { BookingCategory, Candidate, IssueCode } from '../types';
import { findDates, findTimes, suggestYear, type DateHit, type DateOrder } from '../dates';
import { summarizePayment, type PaymentSummary } from '../money';
import type { ProviderInfo } from '../reference';
import { snippet } from '../text';

export interface SegmentContext {
  text: string;
  lines: string[];          // table cells split into separate entries (label lookup)
  rows: string[];           // original lines, cells joined by tabs (row/section logic)
  subject?: string;         // e-mail subject, when the paste included it
  sender?: { name: string; email: string };
  order: DateOrder;
  hebrew: boolean;
  dates: DateHit[];
  providers: ProviderInfo[];
  segmentIndex: number;
  sourceRef: string;
  isCancellation: boolean;
  isModification: boolean;  // an amended / rescheduled booking
}

let keyCounter = 0;
export function newKey(prefix: string): string {
  keyCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${keyCounter}`;
}

export class CandidateBuilder {
  readonly c: Candidate;

  constructor(ctx: SegmentContext, category: BookingCategory, certain = true) {
    this.c = {
      key: newKey(category),
      sourceRef: ctx.sourceRef,
      segmentIndex: ctx.segmentIndex,
      category,
      categoryCertain: certain,
      isCancellation: ctx.isCancellation,
      isModification: ctx.isModification || undefined,
      fields: {},
      evidence: {},
      uncertain: {},
    };
  }

  set(field: string, value: string | null | undefined, evidence: string, issue?: IssueCode): this {
    const v = (value ?? '').trim();
    if (!v) return this;
    this.c.fields[field] = v;
    this.c.evidence[field] = snippet(evidence);
    if (issue) this.c.uncertain[field] = issue;
    return this;
  }

  detail(key: string, value: unknown): this {
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) return this;
    (this.c.details ??= {})[key] = value;
    return this;
  }

  has(field: string): boolean {
    return !!this.c.fields[field];
  }
}

export interface ResolvedDate { iso: string; issue?: IssueCode; hit: DateHit }

// First date in `value`, resolved under the segment's day/month order.
export function dateIn(value: string, ctx: SegmentContext): ResolvedDate | null {
  const hit = findDates(value, ctx.order)[0];
  if (!hit) return null;
  if (hit.yearMissing) {
    const iso = suggestYear(hit, ctx.dates);
    return iso ? { iso, issue: 'year_missing', hit } : null;
  }
  return { iso: hit.iso!, issue: hit.ambiguous ? 'ambiguous' : undefined, hit };
}

export function datesIn(value: string, ctx: SegmentContext): ResolvedDate[] {
  return findDates(value, ctx.order).flatMap(hit => {
    if (hit.yearMissing) {
      const iso = suggestYear(hit, ctx.dates);
      return iso ? [{ iso, issue: 'year_missing' as IssueCode, hit }] : [];
    }
    return [{ iso: hit.iso!, issue: hit.ambiguous ? ('ambiguous' as IssueCode) : undefined, hit }];
  });
}

export function timeIn(value: string): string | null {
  return findTimes(value)[0]?.hhmm ?? null;
}

export function setDate(b: CandidateBuilder, field: string, value: string | undefined, ctx: SegmentContext, evidence: string): boolean {
  if (!value) return false;
  const d = dateIn(value, ctx);
  if (!d) return false;
  b.set(field, d.iso, evidence, d.issue);
  return true;
}

const amountText = (n: number) => String(Math.round(n * 100) / 100);

// Attach the payment summary of `text` to a candidate. Returns the summary
// so extractors can add category-specific notes.
export function applyPayment(b: CandidateBuilder, text: string): PaymentSummary {
  const p = summarizePayment(text);
  const ev = p.totalEvidence ?? '';
  const priceIssue = p.uncertain === 'price_unclear' || p.uncertain === 'payment_unclear' ? p.uncertain : undefined;
  if (p.total != null) b.set('totalPrice', amountText(p.total), ev, priceIssue);
  if (p.currency) b.set('currency', p.currency, ev);
  else if (p.total != null) b.c.uncertain.currency = 'currency_missing';
  if (p.deposit != null) b.set('deposit', amountText(p.deposit), ev);
  if (p.paid != null) b.set('paidAmount', amountText(p.paid), ev);
  if (p.balance != null) b.set('balanceDue', amountText(p.balance), ev);
  if (p.refund != null) b.set('refundAmount', amountText(p.refund), ev);
  if (p.status) b.set('paymentStatus', p.status, ev);

  const sameCurrency = (cur?: string) => !cur || !p.currency || cur === p.currency;
  const extras = p.extras.filter(e => sameCurrency(e.currency));
  if (extras.length) {
    const sum = extras.reduce((s, e) => s + e.amount, 0);
    b.set('extraCharges', amountText(sum), extras.map(e => `${e.label} ${e.amount}`).join(' · '));
    b.c.fields.extraChargesLabel = [...new Set(extras.map(e => e.label))].join(', ').slice(0, 80);
  }
  if (p.securityDeposit) {
    b.set('securityDeposit', amountText(p.securityDeposit.amount), 'refundable deposit hold');
    if (p.securityDeposit.currency) b.c.fields.securityDepositCurrency = p.securityDeposit.currency;
  }
  if (p.points != null) {
    b.set('points', String(p.points), ev);
    if (p.pointsProgram) b.c.fields.pointsProgram = p.pointsProgram;
  }
  if (p.fareValue != null) b.set('fareValue', amountText(p.fareValue), 'fare / total amount on ticket');
  if (p.ancillaries.length) {
    const a = p.ancillaries[0];
    b.set('ancillaryAmount', amountText(a.amount), 'separate service document');
    if (a.currency) b.c.fields.ancillaryCurrency = a.currency;
  }
  if (p.reviewNotes.length) b.c.fields.paymentNotes = p.reviewNotes.join('\n');
  return p;
}

// Distinct non-empty values in order.
export function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

export function providerOf(ctx: SegmentContext, kinds: Array<ProviderInfo['kind']>): ProviderInfo | undefined {
  return ctx.providers.find(p => kinds.includes(p.kind)) ?? ctx.providers.find(p => p.kind === 'ota');
}

// Text between a label hit and the next blank-ish boundary (used when a
// value spans a couple of lines, e.g. "Pick-up\nRome Airport\n12 Mar 10:00").
export function linesAfter(lines: string[], index: number, count: number): string {
  return lines.slice(index, index + count).join('\n');
}

// ---------- Generic facts shared by every category ----------

const GENERIC_SENDER = /^(?:no-?reply|do-?not-?reply|notifications?|info|support|bookings?|reservations?|tickets?|team|customer (?:service|care)|mailer|admin)$/i;
// A closing line only ("Kind regards," / "Thanks,"), never an opening like
// "Thanks for booking!" — the line after that is content, not a signature.
const SIGN_OFF = /^(?:(?:kind|best|warm|warmest)? ?regards|best wishes|(?:yours )?sincerely|see you soon|cheers|many thanks|thank you|thanks|בברכה|בברכה חמה|תודה רבה|תודה|להתראות)\s*[,.!]?$/i;

// Words that name a field or a payment line, never a business or an event.
const FIELD_WORD = /^(?:deposit|prepayment|pre-?paid|balance|total|subtotal|amount|price|payment|paid|charge|fee|tax|vat|guests?|people|persons?|adults?|children|party size|date|time|day|reservation|booking|confirmation|order|reference|number|details|summary|status|confirmed|cancellation|notes?|address|location|venue|meeting point|participants?|tickets?|מקדמה|יתרה|סה["״]?כ|סכום|מחיר|תשלום|שולם|סועדים|אורחים|תאריך|שעה|הזמנה|אישור|מספר הזמנה|פרטים|סטטוס|כתובת|מיקום|משתתפים|כרטיסים)(?:\s+(?:paid|due|required|payment|amount|number|details|info|policy|ששולמה|לתשלום))?$/i;

// Could this text be the name of a restaurant / activity / business?
export function plausibleName(v: string | undefined | null): boolean {
  const t = (v ?? '').trim();
  if (t.length < 2 || t.length > 100) return false;
  if (FIELD_WORD.test(t.replace(/[.,:!]+$/, ''))) return false;
  if (/[:：]/.test(t) || /^\d/.test(t)) return false;                       // "Deposit: €50", "4 - deposit"
  if (/[₪$€£¥]|\b(?:EUR|USD|GBP|ILS|CHF)\b/.test(t)) return false;           // an amount
  if (/\b(?:deposit|prepayment|balance|payment|total)\b|מקדמה|תשלום/i.test(t) && t.split(/\s+/).length <= 3) return false;
  return /\p{L}/u.test(t);
}

// The business that sent the confirmation: the sender's display name (when
// it's a name, not "noreply"), else the name under the sign-off.
export function businessName(ctx: SegmentContext): { name: string; evidence: string } | null {
  const sender = ctx.sender?.name?.trim();
  if (sender && sender.length >= 3 && !GENERIC_SENDER.test(sender) && !/@/.test(sender) && plausibleName(sender)) {
    return { name: sender.slice(0, 100), evidence: `From: ${sender}` };
  }
  for (let i = 0; i < ctx.rows.length - 1; i++) {
    if (!SIGN_OFF.test(ctx.rows[i].trim())) continue;
    const next = ctx.rows[i + 1]?.trim();
    if (next && next.length >= 3 && next.length <= 60 && !/\d{3,}|@|https?:/i.test(next) && plausibleName(next)) {
      return { name: next.replace(/[.,]$/, ''), evidence: `${ctx.rows[i]} ${next}` };
    }
  }
  return null;
}

function tidySentence(v: string): string {
  const t = v.trim().replace(/[.\s]+$/, '').slice(0, 160);
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

const NON_REFUNDABLE = /\bnon[- ]?refundable\b|\bnot refundable\b|\bno refunds?\b|ללא החזר|לא ניתן לבטל/i;
const CANCEL_SENTENCE = /[^.\n]*\b(?:cancell?ation|cancel|refund(?:able)?)\b[^.\n]*/i;

// A short, human-readable cancellation policy, if the e-mail states one.
export function cancellationNote(ctx: SegmentContext): { text: string; evidence: string } | null {
  for (const row of ctx.rows) {
    const labeled = /^(?:cancell?ation(?: policy)?|מדיניות ביטול|ביטול)\s*[:：]\s*(.{3,})$/i.exec(row);
    if (labeled) return { text: tidySentence(labeled[1]), evidence: row };
  }
  for (const row of ctx.rows) {
    if (NON_REFUNDABLE.test(row)) return { text: 'Non-refundable', evidence: row };
  }
  for (const row of ctx.rows) {
    const m = CANCEL_SENTENCE.exec(row);
    if (m && /free|until|before|up to|חינם|עד/i.test(m[0]) && m[0].length <= 160) return { text: tidySentence(m[0]), evidence: row };
  }
  return null;
}

const EXCLUSION = /\b(?:is|are) not included\b|\bnot included\b|\bexcluded\b|\bat (?:an )?extra (?:cost|charge)\b|\bnot part of (?:the|your) booking\b|לא כלול/i;

// What the booking explicitly does NOT include ("Equipment rental is not included.").
export function exclusionsIn(ctx: SegmentContext): string[] {
  return uniq(ctx.rows.filter(r => EXCLUSION.test(r) && r.length <= 160 && !/\b(?:tax|vat|מע"?מ)\b/i.test(r)).map(r => r.replace(/\.$/, '').trim()));
}

// An amended / rescheduled booking (not a cancellation).
export const MODIFICATION_CUE = /\b(?:has|have) been (?:changed|modified|updated|amended|rescheduled|moved)\b|\bwas (?:changed|modified|updated|amended|rescheduled)\b|\b(?:updated|modified|amended|changed|rescheduled) (?:reservation|booking|confirmation|itinerary|ticket|order)s?\b|\b(?:reservation|booking|itinerary) (?:change|update|modification|amendment)\b|\breplaces? (?:the|your) (?:previous|earlier|original) (?:confirmation|booking|reservation)\b|\bnew (?:confirmed )?(?:time|date)\s*[:：]|ההזמנה (?:שונתה|עודכנה)|שינוי (?:ב)?הזמנה|עדכון הזמנה/i;
