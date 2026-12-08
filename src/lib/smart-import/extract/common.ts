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
