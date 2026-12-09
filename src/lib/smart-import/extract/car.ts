import type { Candidate } from '../types';
import { daysBetween, findDates } from '../dates';
import { L, cleanValue, findLabeled, findReference, type LabeledValue } from '../labels';
import { lineSections } from '../sections';
import { CandidateBuilder, applyPayment, dateIn, providerOf, timeIn, type SegmentContext } from './common';
import { extractCancellation } from './cancellation';

const RENTAL_CUE = /car rental|car hire|rental car|rent a car|vehicle|pick[- ]?up|drop[- ]?off|השכרת רכב|רכב שכור|איסוף הרכב|החזרת הרכב/i;
const CATEGORY_PHRASE = /(?:booked |car |vehicle |rental )?(?:category|car group|vehicle group|class) is\s+([^\n.]{3,60})/i;
const OR_SIMILAR = /^([^\n]{3,120}?)\s+or similar\b/im;
const PROTECTION = /protection|insurance|cover(?:age)?|waiver|\bcdw\b|\bldw\b|ביטוח|כיסוי/i;
const DEDUCTIBLE = /\b(?:no|zero) (?:deductible|excess)\b|\bdeductible\s*[:\t]\s*([^\n]{1,40})|\bexcess\s*[:\t]\s*([^\n]{1,40})|ללא השתתפות עצמית/i;
const INCLUDED_VALUE = /^(?:included|incl\.?|free|כלול|ללא עלות)$/i;
const OFFER = /^(?:add|upgrade to|get|buy|purchase|הוסף|הוסיפו|שדרג)\s+(.{3,60})$/i;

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
  const firstLine = text.split('\n').find(l => !findDates(l, null).length && !timeIn(l) && l.length > 2 && !/^see (?:map|directions)$/i.test(l)) ?? '';
  return cleanValue(firstLine.replace(/\d{1,2}:\d{2}.*$/, ''), 160);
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
  if (locHit) b.set(`${prefix}Location`, cleanValue(locHit.value, 160), locHit.line);
  else if (genHit) {
    const loc = locationFrom(blockAfter(ctx, genHit));
    if (loc) b.set(`${prefix}Location`, loc, genHit.line);
  }
}

// Rows of the price breakdown: "<item><TAB>Included" are inclusions,
// "<protection><TAB>CHF 237.29" is purchased cover. CTA lines ("Add driver",
// "Add cross-border driving") are OFFERS — never treated as purchased.
function rentalTerms(ctx: SegmentContext) {
  const sections = lineSections(ctx.rows);
  const inclusions: string[] = [];
  const offers: string[] = [];
  let protection: string | undefined;
  ctx.rows.forEach((row, i) => {
    const cells = row.split('\t').map(c => c.trim()).filter(Boolean);
    const offer = OFFER.exec(row.trim());
    if (offer && cells.length === 1) { offers.push(cleanValue(offer[1], 60)); return; }
    if (sections[i] !== 'payment' && sections[i] !== 'inclusions') return;
    if (cells.length === 2 && INCLUDED_VALUE.test(cells[1])) inclusions.push(cleanValue(cells[0], 60));
    else if (cells.length === 2 && PROTECTION.test(cells[0]) && /\d/.test(cells[1]) && !protection) protection = cleanValue(cells[0], 60);
    else if (sections[i] === 'inclusions' && cells.length === 1 && cells[0].length < 60) inclusions.push(cleanValue(cells[0], 60));
  });
  return { inclusions: [...new Set(inclusions)], offers: [...new Set(offers)], protection };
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
  // Keep the company's own spelling when the sender is the company ("SIXT").
  const senderName = ctx.sender?.name;
  const officialName = (name: string) => (senderName && senderName.toLowerCase() === name.toLowerCase() ? senderName : name);
  if (supplier) b.set('company', cleanValue(supplier.value, 80), supplier.line);
  else if (supplierProvider) b.set('company', officialName(supplierProvider.name), supplierProvider.name);
  if (provider) b.set('provider', officialName(provider.name), provider.name);

  const category = CATEGORY_PHRASE.exec(ctx.text);
  const vehicle = findLabeled(ctx.lines, L.vehicle);
  if (category) b.set('vehicle', cleanValue(category[1], 80), category[0]);
  else if (vehicle && !/^(?:img|image|icon)$/i.test(vehicle.value)) b.set('vehicle', cleanValue(vehicle.value, 120), vehicle.line);
  const similar = OR_SIMILAR.exec(ctx.text);
  if (similar) b.set('models', cleanValue(`${similar[1]} or similar`, 140), similar[0]);
  else if (!b.has('vehicle')) {
    const s = /([A-Z][\w-]+(?: [\w-]+){0,3}) or similar/i.exec(ctx.text);
    if (s) b.set('vehicle', s[0], s[0]);
  }

  const transmission = findLabeled(ctx.lines, L.transmission)?.value
    ?? ctx.lines.find(l => /^(?:automatic|manual|אוטומטי|ידני)$/i.test(l));
  if (transmission) b.set('transmission', cleanValue(transmission, 30), transmission);
  const seats = findLabeled(ctx.lines, L.passengerCapacity);
  if (seats && /^\d{1,2}$/.test(seats.value)) b.set('passengerCapacity', seats.value, seats.line);
  const bags = findLabeled(ctx.lines, L.luggageCapacity);
  if (bags && /^\d{1,2}$/.test(bags.value)) b.set('luggageCapacity', bags.value, bags.line);

  const terms = rentalTerms(ctx);
  const insurance = findLabeled(ctx.lines, L.insurance);
  if (terms.protection) b.set('insurance', terms.protection, terms.protection);
  else if (insurance) b.set('insurance', cleanValue(insurance.value, 160), insurance.line);
  const deductible = DEDUCTIBLE.exec(ctx.text);
  if (deductible) b.set('deductible', cleanValue(deductible[1] ?? deductible[2] ?? 'No deductible', 40), deductible[0]);
  if (terms.inclusions.some(i => /unlimited (?:kilomet|mile)|ק"מ ללא הגבלה/i.test(i)) || /unlimited (?:kilomet|mileage|miles)/i.test(ctx.text)) {
    b.set('mileage', 'Unlimited', 'unlimited kilometers');
  }
  b.detail('inclusions', terms.inclusions).detail('offers', terms.offers);

  const fuelRow = ctx.rows.findIndex(r => /^fuel policy$/i.test(r.trim()));
  if (fuelRow >= 0 && ctx.rows[fuelRow + 1]) b.set('fuelPolicy', cleanValue(`${ctx.rows[fuelRow + 1].split(/\.\s/)[0].replace(/\.$/, '')}.`, 120), ctx.rows[fuelRow + 1]);

  const ref = findReference(ctx.lines, ctx.text);
  if (ref) b.set('bookingReference', ref.value, ref.line);
  applyPayment(b, ctx.text);
  if (/final price may vary|price may change at (?:the )?(?:counter|pick-?up)/i.test(ctx.text)) {
    b.detail('priceNote', 'המחיר הסופי עשוי להשתנות לפי תוספות שייבחרו באיסוף');
  }

  const terms2 = extractCancellation(ctx);
  if (terms2.freeUntil) b.set('freeCancellationUntil', terms2.freeUntil, terms2.evidence ?? terms2.freeUntil);
  if (terms2.nonRefundable) b.set('cancellationPolicy', 'לא ניתן להחזר', 'non-refundable');

  const { pickupDate, returnDate, pickupTime, returnTime } = b.c.fields;
  const stated = /rental\s*\((\d{1,2})\s*days?\)|(\d{1,2})[ -]day rental/i.exec(ctx.text);
  const statedDays = stated ? Number(stated[1] ?? stated[2]) : undefined;
  if (statedDays) b.set('rentalDays', String(statedDays), stated![0]);
  else if (pickupDate && returnDate) {
    const days = daysBetween(pickupDate, returnDate) + (pickupTime && returnTime && returnTime > pickupTime ? 1 : 0);
    if (days > 0) b.c.fields.rentalDays = String(days);
  }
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
