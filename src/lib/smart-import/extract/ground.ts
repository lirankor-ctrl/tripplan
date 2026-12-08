// Trains, buses, ferries and transfers → the transport module.

import type { BookingCategory, Candidate } from '../types';
import { L, cleanValue, findLabeled, findReference } from '../labels';
import { CandidateBuilder, applyPayment, dateIn, providerOf, timeIn, type SegmentContext } from './common';
import { findTimes } from '../dates';

export const GROUND_CUES: Array<[BookingCategory, RegExp]> = [
  ['ferry', /\bferry\b|ferries|sailing|\bvessel\b|\bport\b|\bdeck\b|catamaran|מעבורת|הפלגה|נמל/i],
  ['train', /\btrain\b|\brail\b|railway|platform|carriage|\bcoach \d|trenitalia|italo|sncf|ouigo|eurostar|deutsche bahn|\bICE\b|renfe|trainline|רכבת|רציף|קרון/i],
  ['bus', /\bbus\b|coach station|flix ?bus|bus station|אוטובוס|תחנה מרכזית/i],
  ['transfer', /transfer|shuttle|chauffeur|private driver|meet (?:and|&) greet|welcome ?pickups|suntransfers|airport pick[- ]?up|הסעה|העברה מ|העברה ל|נהג/i],
];

export function groundCategory(text: string): BookingCategory | null {
  const scores = GROUND_CUES.map(([cat, re]) => [cat, (text.match(new RegExp(re.source, 'gi')) ?? []).length] as const);
  scores.sort((a, b) => b[1] - a[1]);
  return scores[0][1] > 0 ? scores[0][0] : null;
}

const ROUTE = /([A-Za-z֐-׿][A-Za-z֐-׿ .'()-]{1,50}?)\s*→\s*([A-Za-z֐-׿][A-Za-z֐-׿ .'()-]{1,50})/;

export function extractGround(ctx: SegmentContext, category: BookingCategory): Candidate[] {
  const b = new CandidateBuilder(ctx, category, true);
  const from = findLabeled(ctx.lines, L.from);
  const to = findLabeled(ctx.lines, L.to);
  if (from) b.set('from', cleanValue(from.value.replace(/\d{1,2}:\d{2}.*$/, ''), 100), from.line);
  if (to) b.set('to', cleanValue(to.value.replace(/\d{1,2}:\d{2}.*$/, ''), 100), to.line);
  if (!from || !to) {
    const route = ROUTE.exec(ctx.text);
    if (route) {
      if (!b.has('from')) b.set('from', cleanValue(route[1], 100), route[0]);
      if (!b.has('to')) b.set('to', cleanValue(route[2], 100), route[0]);
    }
  }

  const depHit = findLabeled(ctx.lines, L.departure, { allowNoColon: true }) ?? findLabeled(ctx.lines, L.date, { allowNoColon: true });
  const arrHit = findLabeled(ctx.lines, L.arrival, { allowNoColon: true });
  const depDate = depHit ? dateIn(depHit.value, ctx) : dateIn(ctx.text, ctx);
  if (depDate) b.set('departureDate', depDate.iso, depDate.hit.text, depDate.issue);
  const depTime = depHit ? timeIn(depHit.value) : null;
  const arrTimeHit = arrHit ? findTimes(arrHit.value)[0] : undefined;
  if (depTime) b.set('departureTime', depTime, depHit!.line);
  else {
    const times = findTimes(ctx.text);
    if (times.length === 1 || (times.length === 2 && !arrHit)) b.set('departureTime', times[0].hhmm, times[0].text);
    if (times.length === 2 && !arrHit) b.set('arrivalTime', times[1].hhmm, times[1].text);
  }
  if (arrTimeHit) b.set('arrivalTime', arrTimeHit.hhmm, arrHit!.line);
  const arrDate = arrHit ? dateIn(arrHit.value, ctx) : null;
  if (arrDate) b.set('arrivalDate', arrDate.iso, arrHit!.line, arrDate.issue);

  const supplier = findLabeled(ctx.lines, L.supplier);
  const provider = providerOf(ctx, [category === 'transfer' ? 'transfer' : category as 'train' | 'bus' | 'ferry']);
  if (supplier) b.set('carrier', cleanValue(supplier.value, 80), supplier.line);
  else if (provider) b.set('carrier', provider.name, provider.name);
  if (provider) b.set('provider', provider.name, provider.name);
  const passengers = findLabeled(ctx.lines, L.passengers);
  if (passengers) b.set('passengers', cleanValue(passengers.value, 120), passengers.line);
  const seats = findLabeled(ctx.lines, L.seats, { allowNoColon: true });
  if (seats) b.set('seats', cleanValue(seats.line, 80), seats.line);
  const ref = findReference(ctx.lines, ctx.text);
  if (ref) b.set('bookingReference', ref.value, ref.line);
  applyPayment(b, ctx.text);

  if (!b.has('from') && !b.has('to') && !b.has('departureDate')) return [];
  return [b.c];
}
