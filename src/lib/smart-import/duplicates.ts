// Duplicate / update detection against bookings already in the trip, plus
// the fingerprint used by the database for idempotent re-imports.
// The same booking imported from an e-mail and from a PDF produces the same
// fingerprint because it is built from booking facts, not from the source.

import type { Event, Flight, Hotel, Restaurant } from '../types';
import type { Candidate, DuplicateMatch } from './types';
import { normalizeName } from './text';
import { parsePrice } from '../expenses';
import { toBooking } from './toBooking';
import { fieldLabel } from './fields';

export interface ExistingBookings {
  flights: Flight[];
  hotels: Hotel[];
  restaurants: Restaurant[];
  events: Event[];
}

const norm = (v?: string) => (v ?? '').trim().toLowerCase();

// "$1248.6" equals "$1248.60"; "1248.6" (bare, historically ₪) equals "₪1248.6".
function samePrice(a?: string, b?: string): boolean {
  const pa = parsePrice(a);
  const pb = parsePrice(b);
  return pa.amount != null && pa.amount === pb.amount && (pa.currency ?? '₪') === (pb.currency ?? '₪');
}
const refOf = (v?: string) => norm(v).replace(/[\s-]/g, '');

export function fingerprint(c: Candidate): string | null {
  const f = c.fields;
  const ref = refOf(f.bookingReference);
  const parts = (...p: Array<string | undefined>) => (p.every(Boolean) ? p.map(x => norm(x)).join('|') : null);
  switch (c.category) {
    case 'flight':
      return f.flightNumber ? parts('flight', f.flightNumber.replace(/\s/g, ''), f.departureDate)
        : parts('flight', f.from, f.to, f.departureDate, f.departureTime);
    case 'train': case 'bus': case 'ferry': case 'transfer':
      return parts(c.category, f.from, f.to, f.departureDate, f.departureTime);
    case 'car_rental':
      return ref ? parts('car', 'ref', ref) : parts('car', normalizeName(f.company ?? ''), f.pickupDate, f.returnDate);
    case 'hotel':
      return ref ? parts('hotel', 'ref', ref) : parts('hotel', normalizeName(f.name ?? ''), f.checkIn, f.checkOut);
    case 'restaurant':
      return ref ? parts('restaurant', 'ref', ref) : parts('restaurant', normalizeName(f.name ?? ''), f.date, f.time);
    case 'activity':
      return ref ? parts('activity', 'ref', ref, f.date) : parts('activity', normalizeName(f.name ?? ''), f.date, f.time);
    case 'insurance':
      return f.policyNumber ? parts('insurance', refOf(f.policyNumber)) : parts('insurance', normalizeName(f.provider ?? ''), f.startDate, f.endDate);
    default:
      return null;
  }
}

// Fields compared per table: [booking field, label key in FIELD_SPECS].
const COMPARE: Record<string, Array<[string, string]>> = {
  flights: [['flightNumber', 'flightNumber'], ['departureAirport', 'from'], ['arrivalAirport', 'to'],
    ['departureDate', 'departureDate'], ['departureTime', 'departureTime'], ['arrivalDate', 'arrivalDate'],
    ['arrivalTime', 'arrivalTime'], ['price', 'totalPrice'], ['bookingReference', 'bookingReference']],
  hotels: [['hotelName', 'name'], ['arrivalDate', 'checkIn'], ['departureDate', 'checkOut'], ['price', 'totalPrice'], ['bookingReference', 'bookingReference']],
  restaurants: [['name', 'name'], ['date', 'date'], ['time', 'time'], ['price', 'totalPrice'], ['bookingReference', 'bookingReference']],
  events: [['name', 'name'], ['date', 'date'], ['time', 'time'], ['price', 'totalPrice'], ['bookingReference', 'bookingReference']],
};

// camelCase projection of the candidate in the shape of the existing rows.
function projection(c: Candidate): Record<string, string | undefined> {
  const { booking } = toBooking(c.category, c.fields, { priceIncludedWith: c.priceIncludedWith });
  const b = booking as Record<string, string | undefined>;
  return {
    flightNumber: b.flight_number, departureAirport: b.departure_airport, arrivalAirport: b.arrival_airport,
    departureDate: b.departure_date, departureTime: b.departure_time, arrivalDate: b.arrival_date,
    arrivalTime: b.arrival_time, price: b.price, bookingReference: b.booking_reference,
    hotelName: b.hotel_name, arrivalDateHotel: b.arrival_date, name: b.name, date: b.date, time: b.time,
    airline: b.airline,
  };
}

function diffsFor(table: string, c: Candidate, existing: Record<string, unknown>) {
  const incoming = projection(c);
  const conflicts: DuplicateMatch['diffs'] = [];
  const additions: DuplicateMatch['diffs'] = [];
  for (const [field, labelKey] of COMPARE[table]) {
    const inc = incoming[field];
    const ex = existing[field] as string | undefined;
    if (!inc) continue;
    const same = field === 'price' ? samePrice(inc, ex) : norm(inc) === norm(ex);
    if (same) continue;
    const d = { field, label: fieldLabel(c.category, labelKey), existing: ex ?? '', incoming: inc };
    (ex ? conflicts : additions).push(d);
  }
  return { conflicts, additions };
}

function similarName(a?: string, b?: string): boolean {
  const x = normalizeName(a ?? '');
  const y = normalizeName(b ?? '');
  return x.length >= 3 && y.length >= 3 && (x.includes(y) || y.includes(x));
}

function overlap(a1?: string, a2?: string, b1?: string, b2?: string): boolean {
  if (!a1 || !b1) return false;
  return a1 <= (b2 || b1) && b1 <= (a2 || a1);
}

export function findDuplicate(c: Candidate, existing: ExistingBookings | undefined): DuplicateMatch | undefined {
  if (!existing || c.category === 'insurance' || c.category === 'other_document') return undefined;
  const f = c.fields;
  const ref = refOf(f.bookingReference);

  type Row = { id: string; bookingReference?: string } & Record<string, unknown>;
  const pick = (table: DuplicateMatch['table'], rows: Row[], strong: (r: Row) => boolean, weak: (r: Row) => boolean): DuplicateMatch | undefined => {
    const strongHit = rows.find(strong);
    const hit = strongHit ?? rows.find(weak);
    if (!hit) return undefined;
    const { conflicts, additions } = diffsFor(table, c, hit);
    const diffs = [...conflicts, ...additions];
    const kind: DuplicateMatch['kind'] = !diffs.length ? 'identical' : strongHit ? 'changed' : conflicts.length ? 'possible' : 'changed';
    return { table, id: hit.id, kind, diffs };
  };

  switch (c.category) {
    case 'hotel':
      return pick('hotels', existing.hotels as unknown as Row[],
        r => !!ref && refOf(r.bookingReference as string) === ref,
        r => similarName(r.hotelName as string, f.name) && overlap(r.arrivalDate as string, r.departureDate as string, f.checkIn, f.checkOut));
    case 'restaurant':
      return pick('restaurants', existing.restaurants as unknown as Row[],
        r => !!ref && refOf(r.bookingReference as string) === ref,
        r => similarName(r.name as string, f.name) && r.date === f.date);
    case 'activity':
      return pick('events', existing.events as unknown as Row[],
        r => !!ref && refOf(r.bookingReference as string) === ref && (!f.date || r.date === f.date),
        r => similarName(r.name as string, f.name) && r.date === f.date);
    case 'car_rental':
      return pick('flights', existing.flights.filter(x => x.transportType === 'car') as unknown as Row[],
        r => !!ref && refOf(r.bookingReference as string) === ref,
        r => r.departureDate === f.pickupDate && similarName(r.airline as string, f.company));
    default: {
      const fn = norm(f.flightNumber).replace(/\s/g, '');
      return pick('flights', existing.flights as unknown as Row[],
        r => (!!fn && norm(r.flightNumber as string).replace(/\s/g, '') === fn && (r.departureDate === f.departureDate || (!!ref && refOf(r.bookingReference as string) === ref))),
        r => r.departureDate === f.departureDate && norm(r.departureAirport as string) === norm(f.from) && norm(r.arrivalAirport as string) === norm(f.to));
    }
  }
}
