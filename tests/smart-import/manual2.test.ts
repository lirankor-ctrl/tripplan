// Regression tests for the second round of manual testing: a ski lesson, a
// train ticket and an amended restaurant reservation failed; two restaurant
// reservations and a museum tour must keep working.

import { describe, expect, it } from 'vitest';
import * as M from '../fixtures/manual2';
import { extractBookings } from '@/lib/smart-import/extract';
import { analyzeCandidates } from '@/lib/smart-import/analyze';
import { splitSegments, normalizeText } from '@/lib/smart-import/text';
import { toBooking } from '@/lib/smart-import/toBooking';
import { bookingExpense } from '@/lib/expenses';
import { buildUpdatePatch } from '@/lib/smart-import/patches';
import { buildCalendarEvents } from '@/lib/calendar';
import type { ExistingBookings } from '@/lib/smart-import/duplicates';
import type { BookingDetails, Event, Flight, Restaurant, Trip } from '@/lib/types';

const TRIP: Trip = { id: 't', name: 'סקי', destination: 'Ischgl', startDate: '2027-01-19', endDate: '2027-01-28', createdAt: '', updatedAt: '' };
const EMPTY: ExistingBookings = { flights: [], hotels: [], restaurants: [], events: [] };
const analyze = (text: string, existing = EMPTY) => analyzeCandidates({ extraction: extractBookings(text), trips: [TRIP], existingByTrip: { t: existing } });
const one = (text: string) => { const c = extractBookings(text).candidates; expect(c).toHaveLength(1); return c[0]; };
const expenseOf = (text: string) => {
  const c = one(text);
  const b = toBooking(c.category, c.fields, { details: c.details }).booking;
  return bookingExpense(b.price as string | undefined, b.details as BookingDetails, 'confirmed');
};

describe('private ski lesson (no literal "activity")', () => {
  const c = one(M.SKI_LESSON);
  it('is an activity with name, provider, start/end, participants, meeting point', () => {
    expect(c.category).toBe('activity');
    expect(c.fields).toMatchObject({
      name: 'Private ski lesson', provider: 'Alpine Snow School', date: '2027-01-21', time: '09:00', endTime: '12:00',
      tickets: '2 adults', venue: 'Example ski school office, Ischgl, Austria', bookingReference: 'SS-270121',
    });
  });
  it('payment, cancellation and exclusions', () => {
    expect(c.fields).toMatchObject({ totalPrice: '240', currency: '€', deposit: '80', balanceDue: '160' });
    expect(c.fields.cancellationPolicy).toBe('Free until 48 hours before the lesson');
    expect(c.details?.exclusions).toEqual(['Equipment rental is not included']);
  });
  it('saved row: €240 expense once, notes keep end time / cancellation / not included', () => {
    const b = toBooking(c.category, c.fields, { details: c.details }).booking;
    expect(b).toMatchObject({ name: 'Private ski lesson', date: '2027-01-21', time: '09:00', price: '€240', provider: 'Alpine Snow School' });
    expect(b.notes).toContain('עד השעה: 12:00');
    expect(b.notes).toContain('לא כלול: Equipment rental is not included');
    expect((b.details as BookingDetails).payment).toMatchObject({ total: 240, deposit: 80, balance: 160 });
    expect(expenseOf(M.SKI_LESSON)?.parsed).toMatchObject({ amount: 240, currency: '€' });
  });
  it('a clean, explicit lesson is saved automatically and appears on the calendar', () => {
    const [a] = analyze(M.SKI_LESSON);
    expect(a.issues).toEqual([]);
    expect(a.autoSave).toBe(true);
    const ev = { id: 'e1', tripId: 't', city: '', name: 'Private ski lesson', date: '2027-01-21', time: '09:00', activityType: 'other' } as Event;
    expect(buildCalendarEvents([], [], [], [ev])[0]).toMatchObject({ date: '2027-01-21', time: '09:00', type: 'event' });
  });
});

describe('train ticket', () => {
  it('"From: Zürich HB / To: …" stays one booking — it is not an e-mail header', () => {
    expect(splitSegments(normalizeText(M.TRAIN))).toHaveLength(1);
    expect(extractBookings(M.TRAIN).candidates).toHaveLength(1);
  });
  const c = one(M.TRAIN);
  it('is a train (not a flight) with stations, times, number, class, passengers', () => {
    expect(c.category).toBe('train');
    expect(c.fields).toMatchObject({
      carrier: 'Swiss Example Rail', from: 'Zürich HB', to: 'Zürich Flughafen', departureDate: '2027-01-28',
      departureTime: '10:02', arrivalTime: '10:14', serviceNumber: 'IC 999', cabinClass: 'First class',
      passengers: '2 adults', bookingReference: 'TR-270128', cancellationPolicy: 'Non-refundable',
    });
  });
  it('the sender header is never read as the departure station', () => {
    expect(c.fields.from).not.toMatch(/Swiss Example Rail|@/);
  });
  it('"Total paid" is the CHF 32 expense; the row is a train in the transport module', () => {
    expect(c.fields).toMatchObject({ totalPrice: '32', currency: 'CHF', paymentStatus: 'paid' });
    const b = toBooking(c.category, c.fields, { details: c.details }).booking;
    expect(b).toMatchObject({ transport_type: 'train', airline: 'Swiss Example Rail', flight_number: 'IC 999', departure_airport: 'Zürich HB', arrival_airport: 'Zürich Flughafen', price: 'CHF 32' });
    expect(b.details).toMatchObject({ cabinClass: 'First class', cancellationPolicy: 'Non-refundable', passengers: '2 adults' });
    const f = { id: 'f', tripId: 't', type: 'international', transportType: 'train', airline: 'Swiss Example Rail', departureAirport: 'Zürich HB', arrivalAirport: 'Zürich Flughafen', departureDate: '2027-01-28', departureTime: '10:02' } as Flight;
    expect(buildCalendarEvents([f], [], [], [])[0]).toMatchObject({ transportType: 'train', title: 'Zürich HB → Zürich Flughafen', time: '10:02' });
  });
});

describe('amended restaurant reservation', () => {
  const original: Restaurant = {
    id: 'r1', tripId: 't', city: 'Zürich', name: 'Alpine Table Zürich', date: '2027-01-26', time: '19:30',
    bookingReference: 'AT-270126', notes: 'Window table please (my note)',
  };
  const withOriginal: ExistingBookings = { ...EMPTY, restaurants: [original] };

  it('reads the NEW time, keeps the previous one apart, and knows it is an amendment', () => {
    const c = one(M.RESTAURANT_UPDATE);
    expect(c.category).toBe('restaurant');
    expect(c.isModification).toBe(true);
    expect(c.fields).toMatchObject({ name: 'Alpine Table Zürich', date: '2027-01-26', time: '20:30', bookingReference: 'AT-270126', guests: '2 adults' });
    expect(c.details?.previous).toEqual({ time: '19:30' });
    expect(c.fields.totalPrice).toBeUndefined();
  });

  it('matches the existing reservation and asks to approve 19:30 → 20:30', () => {
    const [a] = analyze(M.RESTAURANT_UPDATE, withOriginal);
    expect(a.duplicate).toMatchObject({ table: 'restaurants', id: 'r1', kind: 'changed' });
    expect(a.duplicate?.diffs).toEqual([expect.objectContaining({ field: 'time', existing: '19:30', incoming: '20:30' })]);
    expect(a.autoSave).toBe(false);
    expect(a.issues.map(i => i.code)).toContain('update');
  });

  it('the approved update changes only the time and keeps the user\'s notes; no expense', () => {
    const [a] = analyze(M.RESTAURANT_UPDATE, withOriginal);
    const b = toBooking(a.category, a.fields, { details: a.details });
    const patch = buildUpdatePatch(a.duplicate!.diffs, b.booking, undefined);
    expect(patch.time).toBe('20:30');
    expect(patch).not.toHaveProperty('notes');
    expect(patch).not.toHaveProperty('price');
    expect(b.hasExpense).toBe(false);
  });

  it('without the original in the trip it is NOT saved as a new booking automatically', () => {
    const [a] = analyze(M.RESTAURANT_UPDATE);
    expect(a.autoSave).toBe(false);
    expect(a.issues.map(i => i.code)).toContain('modification');
  });

  it('the original confirmation is not an amendment', () => {
    expect(one(M.RESTAURANT_ORIGINAL).isModification).toBeUndefined();
  });
});

describe('flows that already worked keep working', () => {
  it('restaurant without prepayment', () => {
    const c = one(M.RESTAURANT_PLAIN);
    expect(c.category).toBe('restaurant');
    expect(c.fields).toMatchObject({ name: 'Bistro Example', date: '2027-01-22', time: '19:00', guests: '2 people', bookingReference: 'BX-552190' });
    expect(c.fields.totalPrice).toBeUndefined();
    expect(analyze(M.RESTAURANT_PLAIN)[0].autoSave).toBe(true);
  });
  it('restaurant with deposit and balance: €320 counted once', () => {
    const c = one(M.RESTAURANT_DEPOSIT);
    expect(c.fields).toMatchObject({ name: 'Chalet Grill', totalPrice: '320', currency: '€', deposit: '100', paidAmount: '100', balanceDue: '220' });
    expect(expenseOf(M.RESTAURANT_DEPOSIT)?.parsed.amount).toBe(320);
  });
  it('guided museum tour', () => {
    const c = one(M.MUSEUM_TOUR);
    expect(c.category).toBe('activity');
    expect(c.fields).toMatchObject({ name: 'Guided tour of the Kunsthaus', activityType: 'museum', date: '2027-01-27', time: '14:00', totalPrice: '64', currency: 'CHF' });
  });
});

describe('generic robustness', () => {
  it('a booking of no recognisable kind is offered for review, not rejected', () => {
    const text = 'Subject: Booking confirmation QX-55821\n\nYour booking is confirmed.\nBooking reference: QX-55821\nDate: 25 January 2027\nTotal: EUR 50.00';
    const [a] = analyze(text);
    expect(a).toBeTruthy();
    expect(a.categoryCertain).toBe(false);
    expect(a.autoSave).toBe(false);
  });
  it('a real e-mail header still separates two pasted confirmations', () => {
    const two = `${M.SKI_LESSON}\n\n${M.TRAIN}`;
    expect(extractBookings(two).candidates.map(c => c.category)).toEqual(['activity', 'train']);
  });
});
