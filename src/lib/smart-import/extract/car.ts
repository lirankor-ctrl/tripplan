import type { Candidate } from '../types';
import { findDates } from '../dates';
import { L, cleanValue, findLabeled, findReference, type LabeledValue } from '../labels';
import { CandidateBuilder, applyPayment, dateIn, providerOf, timeIn, type SegmentContext } from './common';

const RENTAL_CUE = /car rental|car hire|rental car|rent a car|vehicle|pick[- ]?up|drop[- ]?off|השכרת רכב|רכב שכור|איסוף הרכב|החזרת הרכב/i;

export function hasCarSignals(ctx: SegmentContext): boolean {
  return RENTAL_CUE.test(ctx.text)
    && !!(findLabeled(ctx.lines, L.pickup, { allowNoColon: true }) || findLabeled(ctx.lines, L.pickupDate))
    && !!(findLabeled(ctx.lines, L.dropoff, { allowNoColon: true }) || findLabeled(ctx.lines, L.dropoffDate));
}

// A "Pick-up" block may hold location, date and time on one or several lines.
function blockAfter(ctx: SegmentContext, hit: LabeledValue, lines = 3): string {
  return [hit.value, ...ctx.lines.slice(hit.index + 1, hit.index + lines)].join('\n');
}

function locationFrom(text: string): string {
  const firstLine = text.split('\n').find(l => !findDates(l, null).length && !timeIn(l) && l.length > 2) ?? '';
  return cleanValue(firstLine.replace(/\d{1,2}:\d{2}.*$/, ''), 120);
}

function fillLeg(b: CandidateBuilder, ctx: SegmentContext, prefix: 'pickup' | 'return',
  general: RegExp, location: RegExp, date: RegExp): void {
  const locHit = findLabeled(ctx.lines, location);
  const dateHit = findLabeled(ctx.lines, date);
  const genHit = findLabeled(ctx.lines, general, { allowNoColon: true });
  const block = dateHit ? blockAfter(ctx, dateHit, 2) : genHit ? blockAfter(ctx, genHit) : '';
  const d = block ? dateIn(block, ctx) : null;
  if (d) b.set(`${prefix}Date`, d.iso, d.hit.text, d.issue);
  const t = block ? timeIn(block) : null;
  if (t) b.set(`${prefix}Time`, t, block);
  if (locHit) b.set(`${prefix}Location`, cleanValue(locHit.value, 120), locHit.line);
  else if (genHit) {
    const loc = locationFrom(blockAfter(ctx, genHit));
    if (loc) b.set(`${prefix}Location`, loc, genHit.line);
  }
}

export function extractCar(ctx: SegmentContext): Candidate[] {
  if (!hasCarSignals(ctx)) return [];
  const b = new CandidateBuilder(ctx, 'car_rental', true);
  fillLeg(b, ctx, 'pickup', L.pickup, L.pickupLocation, L.pickupDate);
  fillLeg(b, ctx, 'return', L.dropoff, L.dropoffLocation, L.dropoffDate);

  const supplier = findLabeled(ctx.lines, L.supplier);
  const provider = providerOf(ctx, ['car_rental']);
  // A broker (Rentalcars.com) names the actual supplier separately.
  const supplierProvider = ctx.providers.find(p => p.kind === 'car_rental' && p.name !== 'Rentalcars.com' && p.name !== 'Discover Cars');
  if (supplier) b.set('company', cleanValue(supplier.value, 80), supplier.line);
  else if (supplierProvider) b.set('company', supplierProvider.name, supplierProvider.name);
  if (provider) b.set('provider', provider.name, provider.name);

  const vehicle = findLabeled(ctx.lines, L.vehicle);
  if (vehicle) b.set('vehicle', cleanValue(vehicle.value, 120), vehicle.line);
  else {
    const similar = /([A-Z][\w-]+(?: [\w-]+){0,3}) or similar/i.exec(ctx.text);
    if (similar) b.set('vehicle', similar[0], similar[0]);
  }
  const insurance = findLabeled(ctx.lines, L.insurance);
  if (insurance) b.set('insurance', cleanValue(insurance.value, 160), insurance.line);
  const ref = findReference(ctx.lines, ctx.text);
  if (ref) b.set('bookingReference', ref.value, ref.line);
  applyPayment(b, ctx.text);

  const { pickupDate, returnDate, pickupTime, returnTime } = b.c.fields;
  if (pickupDate && returnDate && (returnDate < pickupDate
    || (returnDate === pickupDate && pickupTime && returnTime && returnTime <= pickupTime))) {
    b.c.uncertain.returnDate = 'inconsistent';
  }
  if (!b.has('returnLocation') && b.has('pickupLocation')) {
    // "Same as pick-up" is common; only copy when the text says so.
    if (/same (?:as|location)|אותו (?:סניף|מקום)/i.test(ctx.text)) b.set('returnLocation', b.c.fields.pickupLocation, 'same as pick-up');
  }
  return [b.c];
}
