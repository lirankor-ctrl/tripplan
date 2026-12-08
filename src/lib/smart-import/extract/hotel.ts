import type { Candidate } from '../types';
import { daysBetween } from '../dates';
import { L, cleanValue, findLabeled, findReference } from '../labels';
import { AIRPORTS } from '../reference';
import { CandidateBuilder, applyPayment, providerOf, setDate, timeIn, type SegmentContext } from './common';

// "Your booking at X is confirmed", "Reservation confirmed for X", Hebrew forms.
const NAME_PATTERNS: RegExp[] = [
  /(?:booking|reservation|stay)\s+(?:is\s+confirmed\s+)?(?:at|in)\s+(.{3,80}?)(?:\s+is\s+(?:now\s+)?confirmed|\s+has been|[.!\n]|$)/i,
  /(?:confirmed|confirmation)[:!]?\s+(?:at|for)\s+(.{3,80}?)(?:[.!\n]|$)/i,
  /(?:you(?:'re| are) (?:going to|staying at))\s+(.{3,80}?)(?:[.!\n]|$)/i,
  /(?:thank you for|thanks for) (?:choosing|booking(?: with| at)?|staying (?:with|at))\s+(.{3,60}?)(?:[.!,\n]|$)/i,
  /ההזמנה (?:שלך|שלכם) (?:ב|ל)(.{3,60}?) (?:אושרה|מאושרת|הושלמה)/,
  /אישור הזמנה\s*[-:]\s*(.{3,60})$/m,
  // A short stand-alone line that is itself a hotel name ("Hotel Sample Riverside").
  /^((?:[Hh]otel|[Hh]ôtel|[Aa]lbergo|[Hh]ostal|[Hh]ostel|[Rr]esort|[Ii]nn)\s+[A-Z][^\n:]{2,50}|[A-Z][^\n:]{2,40}\s+(?:[Hh]otel|[Rr]esort|[Ii]nn|[Ss]uites|B&B))$/m,
];

const CITY_NAMES = new Set(Object.values(AIRPORTS).flatMap(a => [a.city.toLowerCase(), a.he]));

function cityFromAddress(address: string): string | undefined {
  const parts = address.split(',').map(p => p.replace(/\d{3,}/g, '').trim()).filter(Boolean);
  return parts.reverse().find(p => CITY_NAMES.has(p.toLowerCase()) || CITY_NAMES.has(p));
}

export function hasHotelSignals(ctx: SegmentContext): boolean {
  return !!findLabeled(ctx.lines, L.checkIn, { allowNoColon: true }) && !!findLabeled(ctx.lines, L.checkOut, { allowNoColon: true });
}

export function extractHotel(ctx: SegmentContext): Candidate[] {
  const inHit = findLabeled(ctx.lines, L.checkIn, { allowNoColon: true });
  const outHit = findLabeled(ctx.lines, L.checkOut, { allowNoColon: true });
  if (!inHit || !outHit) return [];
  const b = new CandidateBuilder(ctx, 'hotel', true);

  if (!setDate(b, 'checkIn', inHit.value, ctx, inHit.line)) b.c.uncertain.checkIn = 'missing';
  if (!setDate(b, 'checkOut', outHit.value, ctx, outHit.line)) b.c.uncertain.checkOut = 'missing';
  const inTime = timeIn(inHit.value);
  if (inTime) b.c.fields.checkInTime = inTime;

  const named = findLabeled(ctx.lines, L.hotelName);
  if (named) b.set('name', cleanValue(named.value, 120), named.line);
  else {
    for (const re of NAME_PATTERNS) {
      const m = re.exec(ctx.text);
      if (m) { b.set('name', cleanValue(m[1], 120), m[0]); break; }
    }
  }

  const address = findLabeled(ctx.lines, L.address);
  if (address) {
    b.set('address', cleanValue(address.value, 200), address.line);
    const city = cityFromAddress(address.value);
    if (city) b.set('city', city, address.line);
  }
  const ref = findReference(ctx.lines, ctx.text);
  if (ref) b.set('bookingReference', ref.value, ref.line);

  const nightsMatch = /(\d{1,2})\s*(?:nights?|לילות|לילה)\b/i.exec(ctx.text);
  if (nightsMatch) b.set('nights', nightsMatch[1], nightsMatch[0]);
  const guests = findLabeled(ctx.lines, L.guests) ?? null;
  const guestsInline = /(\d{1,2})\s*(?:adults?|guests?|people|persons|מבוגרים|אורחים)/i.exec(ctx.text);
  if (guests) b.set('guests', cleanValue(guests.value, 60), guests.line);
  else if (guestsInline) b.set('guests', guestsInline[0], guestsInline[0]);
  const room = findLabeled(ctx.lines, L.roomType);
  if (room) b.set('roomType', cleanValue(room.value, 120), room.line);
  const cancel = findLabeled(ctx.lines, L.cancellation, { allowNoColon: true });
  if (cancel) b.set('cancellationPolicy', cleanValue(cancel.value, 200), cancel.line);

  const provider = providerOf(ctx, ['hotel']);
  if (provider) b.set('provider', provider.name, provider.name);
  applyPayment(b, ctx.text);

  const { checkIn, checkOut, nights } = b.c.fields;
  if (checkIn && checkOut) {
    const span = daysBetween(checkIn, checkOut);
    if (span <= 0) b.c.uncertain.checkOut = 'inconsistent';
    else if (nights && Number(nights) !== span) b.c.uncertain.nights = 'inconsistent';
  }
  if (!b.has('name')) b.c.uncertain.name = 'missing';
  return [b.c];
}
