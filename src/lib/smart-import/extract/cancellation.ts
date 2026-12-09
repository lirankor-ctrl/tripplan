// Structured cancellation terms: penalty tiers ("from <date>: 40 %, EUR
// 4,464"), free-cancellation deadline and non-refundable notices. Amounts in
// a cancellation table are penalties — never costs (money.ts excludes them).

import { findAmounts } from '../money';
import { sectionText } from '../sections';
import { dateIn, type SegmentContext } from './common';

export interface CancellationTier {
  from?: string;          // YYYY-MM-DD from which the charge applies
  percent?: number;
  amount?: number;
  currency?: string;
  description?: string;
}

export interface CancellationTerms {
  tiers: CancellationTier[];
  freeUntil?: string;
  nonRefundable?: boolean;
  notes: string[];
  evidence?: string;
}

const FREE_UNTIL = /free cancell?ation (?:until|before|up to|till|through)\s+([^\n.]{4,40})|ביטול (?:חינם|ללא עלות) (?:עד|לפני)\s+([^\n.]{4,30})/i;
const NON_REFUNDABLE = /\bnon[- ]?refundable\b|לא (?:ניתן )?(?:להחזר|ניתנת להחזר)/i;
const INTRO = /^(?:the following cancell?ation (?:charges|fees|conditions) apply|cancell?ation from|penalty description|amount)\b/i;

export function extractCancellation(ctx: SegmentContext): CancellationTerms {
  const terms: CancellationTerms = { tiers: [], notes: [] };
  const free = FREE_UNTIL.exec(ctx.text);
  if (free) {
    const d = dateIn(free[1] ?? free[2], ctx);
    if (d) { terms.freeUntil = d.iso; terms.evidence = free[0]; }
  }

  const section = sectionText(ctx.rows, 'cancellation');
  if (section) {
    let tier: CancellationTier | null = null;
    for (const raw of section.split('\n')) {
      const line = raw.replace(/\t/g, ' ').trim();
      if (!line || INTRO.test(line)) continue;
      if (line.length > 120) {
        terms.notes.push(line.length > 260 ? `${line.slice(0, 259)}…` : line);
        continue;
      }
      const d = line.length <= 60 ? dateIn(line, ctx) : null;
      const pct = /(\d{1,3})\s*%/.exec(line);
      const amount = findAmounts(line)[0];
      if (d && !pct && !amount) {
        tier = { from: d.iso };
        terms.tiers.push(tier);
        continue;
      }
      if (pct) {
        if (!tier || tier.percent != null) { tier = {}; terms.tiers.push(tier); }
        tier.percent = Number(pct[1]);
        tier.description = line.replace(/\s+/g, ' ').slice(0, 80);
        if (d && !tier.from) tier.from = d.iso;
      }
      if (amount && tier && tier.amount == null) {
        tier.amount = amount.amount;
        tier.currency = amount.currency ?? undefined;
      }
    }
    terms.tiers = terms.tiers.filter(t => t.percent != null || t.amount != null);
    if (!terms.evidence && terms.tiers.length) terms.evidence = section.split('\n').slice(0, 4).join(' ');
  }
  if (NON_REFUNDABLE.test(ctx.text) && !terms.tiers.length && !terms.freeUntil) terms.nonRefundable = true;
  return terms;
}

function heDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

// Short Hebrew summary for the editable policy field.
export function cancellationSummary(t: CancellationTerms, money: (n: number, cur?: string) => string): string {
  const parts: string[] = [];
  if (t.freeUntil) parts.push(`ביטול חינם עד ${heDate(t.freeUntil)}`);
  for (const tier of t.tiers) {
    const when = tier.from ? `מ-${heDate(tier.from)}` : '';
    const pct = tier.percent != null ? `${tier.percent}%` : '';
    const amt = tier.amount != null ? `(${money(tier.amount, tier.currency)})` : '';
    parts.push([when, pct, amt].filter(Boolean).join(' '));
  }
  if (t.nonRefundable) parts.push('לא ניתן להחזר');
  return parts.join(' · ');
}
