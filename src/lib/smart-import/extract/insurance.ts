// Travel insurance → stored as a Documents-module record (no booking table).

import type { Candidate } from '../types';
import { L, cleanValue, extractReference, findLabeled } from '../labels';
import { CandidateBuilder, applyPayment, datesIn, providerOf, type SegmentContext } from './common';

export const INSURANCE_CUE = /travel insurance|insurance policy|policy (?:number|schedule|certificate)|insured|coverage|ביטוח נסיעות|פוליסה|מבוטח|ביטוח לחו["״]?ל/i;

export function extractInsurance(ctx: SegmentContext): Candidate[] {
  if (!INSURANCE_CUE.test(ctx.text)) return [];
  const b = new CandidateBuilder(ctx, 'insurance', true);
  const insurer = findLabeled(ctx.lines, L.insurer);
  const provider = providerOf(ctx, ['insurance']);
  if (insurer) b.set('provider', cleanValue(insurer.value, 80), insurer.line);
  else if (provider) b.set('provider', provider.name, provider.name);

  const policy = findLabeled(ctx.lines, L.policyNumber, { allowNoColon: true });
  const policyValue = policy ? extractReference(policy.value) : null;
  if (policyValue) b.set('policyNumber', policyValue, policy!.line);

  const coverage = findLabeled(ctx.lines, L.coverage, { allowNoColon: true });
  const dates = datesIn(coverage ? `${coverage.value}\n${ctx.lines[coverage.index + 1] ?? ''}` : '', ctx);
  if (dates[0]) b.set('startDate', dates[0].iso, coverage!.line, dates[0].issue);
  if (dates[1]) b.set('endDate', dates[1].iso, coverage!.line, dates[1].issue);
  if (b.c.fields.startDate && b.c.fields.endDate && b.c.fields.endDate < b.c.fields.startDate) {
    b.c.uncertain.endDate = 'inconsistent';
  }
  const insured = findLabeled(ctx.lines, L.insured);
  if (insured) b.set('insured', cleanValue(insured.value, 160), insured.line);
  applyPayment(b, ctx.text);
  if (!b.has('provider')) b.c.uncertain.provider = 'missing';
  if (!b.has('startDate')) b.c.uncertain.startDate = 'missing';
  return [b.c];
}
