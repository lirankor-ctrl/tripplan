// Pick the trip a booking belongs to, from dates first and destination second.

import type { Trip } from '../types';
import type { Candidate, TripMatch } from './types';
import { addDays } from './dates';
import { AIRPORTS } from './reference';
import { normalizeName } from './text';

const TOLERANCE_DAYS = 1; // e.g. an overnight flight the evening before the trip starts

// Unique cities (several airports share one) with names ≥ 4 chars, so short
// names don't produce accidental substring matches.
const CITIES = [...new Map(Object.values(AIRPORTS).map(a => [a.city, a])).values()].filter(a => a.city.length >= 4);

export function bookingSpan(c: Candidate): { start?: string; end?: string } {
  const f = c.fields;
  switch (c.category) {
    case 'hotel': return { start: f.checkIn, end: f.checkOut ?? f.checkIn };
    case 'car_rental': return { start: f.pickupDate, end: f.returnDate ?? f.pickupDate };
    case 'restaurant':
    case 'activity': return { start: f.date, end: f.date };
    case 'insurance':
    case 'other_document': return { start: f.startDate, end: f.endDate ?? f.startDate };
    default: return { start: f.departureDate, end: f.arrivalDate ?? f.departureDate };
  }
}

export function locationHints(c: Candidate): string[] {
  const f = c.fields;
  const raw = [f.city, f.to, f.toName, f.address, f.pickupLocation, f.venue, f.name].filter(Boolean) as string[];
  const hints = new Set<string>();
  for (const r of raw) {
    hints.add(r);
    const airport = AIRPORTS[r.toUpperCase()];
    if (airport) { hints.add(airport.city); hints.add(airport.he); }
    // City names in either language → the other language ("London" ↔ "לונדון").
    const lower = r.toLowerCase();
    for (const a of CITIES) {
      if (lower.includes(a.city.toLowerCase()) || r.includes(a.he)) { hints.add(a.city); hints.add(a.he); }
    }
  }
  return [...hints];
}

function destinationMatches(trip: Trip, hints: string[]): boolean {
  const hay = normalizeName(`${trip.destination} ${trip.name}`);
  if (!hay) return false;
  return hints.some(h => {
    const n = normalizeName(h);
    return n.length >= 3 && (hay.includes(n) || n.split(' ').some(w => w.length >= 4 && hay.includes(w)));
  });
}

function fits(trip: Trip, start?: string, end?: string): boolean {
  if (!trip.startDate || !trip.endDate || !start) return false;
  const from = addDays(trip.startDate, -TOLERANCE_DAYS);
  const to = addDays(trip.endDate, TOLERANCE_DAYS);
  return start >= from && (end ?? start) <= to;
}

export function matchTrip(
  c: Candidate,
  trips: Trip[],
  preferredTripId?: string,
  span: { start?: string; end?: string } = bookingSpan(c),
): TripMatch {
  const { start, end } = span;
  const hints = locationHints(c);
  const suggestedTrip = start
    ? { destination: hints.find(h => /[֐-׿]/.test(h)) ?? hints[0] ?? '', startDate: start, endDate: end ?? start }
    : undefined;

  const dated = trips.filter(t => fits(t, start, end));
  const preferred = preferredTripId ? trips.find(t => t.id === preferredTripId) : undefined;

  if (preferred) {
    const preferredUndated = !preferred.startDate || !preferred.endDate;
    if (preferredUndated || dated.some(t => t.id === preferred.id) || !start) {
      return { status: 'matched', tripId: preferred.id, candidateTripIds: [preferred.id] };
    }
    const others = dated.filter(t => t.id !== preferred.id).map(t => t.id);
    return { status: 'ambiguous', tripId: preferred.id, candidateTripIds: [preferred.id, ...others], mismatchPreferred: true, suggestedTrip };
  }

  if (dated.length === 1) return { status: 'matched', tripId: dated[0].id, candidateTripIds: [dated[0].id] };
  if (dated.length > 1) {
    const byPlace = dated.filter(t => destinationMatches(t, hints));
    if (byPlace.length === 1) return { status: 'matched', tripId: byPlace[0].id, candidateTripIds: dated.map(t => t.id) };
    return { status: 'ambiguous', candidateTripIds: dated.map(t => t.id), suggestedTrip };
  }
  // No date fit: trips without dates whose destination matches are options, never automatic.
  const undatedByPlace = trips.filter(t => (!t.startDate || !t.endDate) && destinationMatches(t, hints));
  if (undatedByPlace.length) return { status: 'ambiguous', candidateTripIds: undatedByPlace.map(t => t.id), suggestedTrip };
  return { status: 'none', candidateTripIds: [], suggestedTrip };
}
