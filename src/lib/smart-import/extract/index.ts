// Entry point of the deterministic extraction engine.
//
//   normalize → split into confirmations → per confirmation:
//     strong structured extractors (flights, hotels, car rentals) →
//     otherwise score the remaining categories and run the best one.
//
// New provider-specific logic plugs in through reference.ts (detection and
// classification bias) and the label dictionary in labels.ts.

import type { BookingCategory, Candidate, ExtractionResult } from '../types';
import { detectNumericOrder, findDates } from '../dates';
import { detectProviders } from '../reference';
import { isEmailHeaderLine, isMostlyHebrew, normalizeText, splitSegments, toLines } from '../text';
import { cleanEmailText, type CleanedText } from '../noise';
import { MODIFICATION_CUE, type SegmentContext } from './common';
import { extractFlights } from './flight';
import { extractHotel, hasHotelSignals } from './hotel';
import { extractCar, hasCarSignals } from './car';
import { ACTIVITY_CUE, RESTAURANT_CUE, extractActivity, extractRestaurant } from './events';
import { GROUND_CUES, extractGround } from './ground';
import { INSURANCE_CUE, extractInsurance } from './insurance';

const CANCEL_LINE = /\b(?:has been|was|is now|successfully)\s+cancell?ed\b|\bcancell?ation (?:confirmation|confirmed)\b|\bbooking cancell?ed\b|\breservation cancell?ed\b|\bcancell?ed (?:booking|reservation|order)\b|ההזמנה בוטלה|בוטלה בהצלחה|אישור ביטול|ביטול הזמנה מס/i;
const NOT_CANCEL = /free cancell?ation|cancell?ation policy|cancel (?:for free|up to|before)|ביטול חינם|מדיניות ביטול|ניתן לבטל/i;
const STRICT_CHECKIN = /check[- ]?in|צ['׳]?ק[- ]?אין/i;
const TRANSFER_ONLY = /transfer|shuttle|chauffeur|private driver|הסעה/i;
const RENTAL_WORD = /rental|hire|rent a car|השכרת|השכרה/i;
const BOOKING_WORD = /\b(?:confirm(?:ed|ation)|reservation|booking|booked|reference|ticket)\b|אישור|הזמנה|אסמכתא/i;

function isCancellation(text: string): boolean {
  return text.split('\n').some(l => CANCEL_LINE.test(l) && !NOT_CANCEL.test(l));
}

function count(re: RegExp, text: string): number {
  return (text.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)) ?? []).length;
}

const HEADER_SENDER = /^(?:from|מאת)\s*:\s*(.{1,100}?)\s*<([^<>\s@]+@[^<>\s]+)>\s*$/i;
const HEADER_SUBJECT = /^(?:subject|נושא)\s*:\s*(.+)$/i;

// Sender and subject from a plain "From: / Subject:" header in this segment.
function segmentHeader(rows: string[]): Omit<CleanedText, 'text'> {
  const out: Omit<CleanedText, 'text'> = {};
  for (const r of rows.slice(0, 12)) {
    const from = HEADER_SENDER.exec(r);
    if (from && !out.sender) out.sender = { name: from[1].replace(/^["']|["']$/g, '').trim(), email: from[2].toLowerCase() };
    const subj = HEADER_SUBJECT.exec(r);
    if (subj && !out.subject) out.subject = subj[1].trim();
  }
  return out;
}

function buildContext(text: string, segmentIndex: number, sourceRef: string, meta: Omit<CleanedText, 'text'> = {}): SegmentContext {
  const hebrew = isMostlyHebrew(text);
  const order = detectNumericOrder(text, hebrew);
  const allRows = toLines(text);
  const header = segmentHeader(allRows);
  // Header lines ("From: Shop <a@b>", "Subject: …") are never booking
  // fields: "From:" must not be read as a departure station.
  const rows = allRows.filter(r => !isEmailHeaderLine(r));
  const isCancel = isCancellation(text);
  return {
    text,
    rows,
    // Table cells become separate entries for label lookup.
    lines: rows.flatMap(r => r.split('\t')).map(c => c.trim()).filter(Boolean),
    subject: (segmentIndex === 0 ? meta.subject : undefined) ?? header.subject,
    sender: (segmentIndex === 0 ? meta.sender : undefined) ?? header.sender,
    order,
    hebrew,
    dates: findDates(text, order),
    providers: detectProviders(segmentIndex === 0 && meta.sender ? `${meta.sender.name} ${meta.sender.email}\n${text}` : text),
    segmentIndex,
    sourceRef,
    isCancellation: isCancel,
    isModification: !isCancel && MODIFICATION_CUE.test(text),
  };
}

// Score the categories that have no strong structural signature.
function fallbackCategory(ctx: SegmentContext): { category: BookingCategory; certain: boolean } | null {
  const bias = (kind: string) => (ctx.providers.some(p => p.kind === kind) ? 3 : 0);
  const scores: Array<[BookingCategory, number]> = [
    ['restaurant', count(RESTAURANT_CUE, ctx.text) + bias('restaurant')],
    ['activity', count(ACTIVITY_CUE, ctx.text) + bias('activity')],
    ['insurance', count(INSURANCE_CUE, ctx.text) * 2 + bias('insurance')],
    ...GROUND_CUES.map(([cat, re]) => [cat, count(re, ctx.text) + bias(cat)] as [BookingCategory, number]),
  ];
  scores.sort((a, b) => b[1] - a[1]);
  if (scores[0][1] === 0) return null;
  return { category: scores[0][0], certain: scores[0][1] - scores[1][1] >= 2 };
}

const PRICE_KEYS = ['totalPrice', 'currency', 'deposit', 'paidAmount', 'balanceDue', 'refundAmount', 'paymentStatus'];

// A confirmation holding several bookings (e.g. flight + hotel package) with
// one price: keep the price once, on the first booking, and ask the user to
// confirm it — never count it per booking.
function dedupeSharedPrice(found: Candidate[]): Candidate[] {
  const priced = found.filter(c => c.fields.totalPrice && !c.priceIncludedWith);
  const groups = new Set(priced.map(c => c.groupKey ?? c.key));
  if (groups.size < 2) return found;
  const owner = priced[0];
  const sameTotal = priced.every(c => c.fields.totalPrice === owner.fields.totalPrice && c.fields.currency === owner.fields.currency);
  if (!sameTotal) return found;
  owner.uncertain.totalPrice = 'price_unclear';
  for (const c of priced.slice(1)) {
    for (const k of PRICE_KEYS) { delete c.fields[k]; delete c.evidence[k]; delete c.uncertain[k]; }
    c.priceIncludedWith = owner.key;
  }
  return found;
}

function extractSegment(ctx: SegmentContext): Candidate[] {
  return dedupeSharedPrice(extractStructuredOrFallback(ctx));
}

function extractStructuredOrFallback(ctx: SegmentContext): Candidate[] {
  const found: Candidate[] = [];
  const flights = extractFlights(ctx);
  found.push(...flights);

  if (hasHotelSignals(ctx) && (!flights.length || STRICT_CHECKIN.test(ctx.text))) {
    found.push(...extractHotel(ctx));
  }
  const transferOnly = TRANSFER_ONLY.test(ctx.text) && !RENTAL_WORD.test(ctx.text);
  if (!transferOnly && hasCarSignals(ctx) && (!flights.length || RENTAL_WORD.test(ctx.text))) {
    found.push(...extractCar(ctx));
  }
  if (found.length) return found;

  const fallback = fallbackCategory(ctx);
  // Clearly a booking, but of no recognisable kind: offer it for review
  // (editable, category to confirm) instead of rejecting the whole paste.
  if (!fallback) {
    if (!BOOKING_WORD.test(ctx.text) || !ctx.dates.length) return [];
    return extractActivity(ctx, { force: true }).map(c => ({ ...c, categoryCertain: false }));
  }
  let result: Candidate[] = [];
  switch (fallback.category) {
    case 'restaurant': result = extractRestaurant(ctx); break;
    case 'activity': result = extractActivity(ctx); break;
    case 'insurance': result = extractInsurance(ctx); break;
    default: result = extractGround(ctx, fallback.category);
  }
  if (!result.length && fallback.category !== 'activity') result = extractActivity(ctx);
  return result.map(c => ({ ...c, categoryCertain: c.categoryCertain && fallback.certain }));
}

export function extractBookings(rawText: string, sourceRef = 's1'): ExtractionResult {
  const cleaned = cleanEmailText(normalizeText(rawText));
  const text = cleaned.text;
  const segments = splitSegments(text);
  const list = segments.length ? segments : [text];
  const candidates: Candidate[] = [];
  const notes: string[] = [];
  list.forEach((segment, i) => {
    const found = extractSegment(buildContext(segment, i, sourceRef, cleaned));
    if (!found.length) notes.push(list.length > 1 ? `לא זוהתה הזמנה בקטע ${i + 1}` : 'לא זוהתה הזמנה בטקסט');
    candidates.push(...found);
  });
  return { candidates, segmentCount: list.length, notes };
}
