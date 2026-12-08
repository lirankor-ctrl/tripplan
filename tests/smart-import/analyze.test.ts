import { describe, expect, it } from 'vitest';
import * as F from '../fixtures/bookings';
import { extractBookings } from '@/lib/smart-import/extract';
import { analyzeCandidates } from '@/lib/smart-import/analyze';
import { toBooking } from '@/lib/smart-import/toBooking';
import type { ExistingBookings } from '@/lib/smart-import/duplicates';
import type { Trip, Flight, Hotel } from '@/lib/types';

const trip = (id: string, destination: string, startDate: string, endDate: string): Trip => ({
  id, name: `טיול ל${destination}`, destination, startDate, endDate, createdAt: '', updatedAt: '',
});
const LONDON = trip('t-london', 'לונדון', '2027-03-10', '2027-03-17');
const ROME = trip('t-rome', 'רומא', '2027-03-11', '2027-03-16');
const PARIS_SAME_DATES = trip('t-paris', 'פריז', '2027-03-10', '2027-03-17');
const OLD = trip('t-old', 'אתונה', '2025-05-01', '2025-05-10');
const EMPTY: ExistingBookings = { flights: [], hotels: [], restaurants: [], events: [] };

function analyze(text: string, trips: Trip[], opts: { preferred?: string; existing?: Record<string, ExistingBookings> } = {}) {
  return analyzeCandidates({
    extraction: extractBookings(text), trips, preferredTripId: opts.preferred,
    existingByTrip: opts.existing ?? Object.fromEntries(trips.map(t => [t.id, EMPTY])),
  });
}

describe('trip matching', () => {
  it('auto-saves a clean booking into the single matching trip', () => {
    const [a] = analyze(F.BOOKING_COM_HOTEL, [LONDON, OLD]);
    expect(a.trip).toMatchObject({ status: 'matched', tripId: 't-london' });
    expect(a.issues).toEqual([]);
    expect(a.autoSave).toBe(true);
  });

  it('uses the destination (Hebrew trip name vs. English hotel city) to break a date tie', () => {
    const [a] = analyze(F.BOOKING_COM_HOTEL, [LONDON, PARIS_SAME_DATES]);
    expect(a.trip.tripId).toBe('t-london');
  });

  it('asks when several trips fit equally', () => {
    const other = trip('t-other', 'סקוטלנד', '2027-03-09', '2027-03-18');
    const [a] = analyze(F.AIRBNB, [trip('a', 'x', '2027-07-01', '2027-07-08'), trip('b', 'y', '2027-07-01', '2027-07-09'), other]);
    expect(a.trip.status).toBe('ambiguous');
    expect(a.autoSave).toBe(false);
  });

  it('suggests a new trip when nothing matches', () => {
    const [a] = analyze(F.BOOKING_COM_HOTEL, [OLD]);
    expect(a.trip.status).toBe('none');
    expect(a.trip.suggestedTrip).toMatchObject({ startDate: '2027-03-10', endDate: '2027-03-17' });
    expect(a.autoSave).toBe(false);
  });

  it('matches historical trips too', () => {
    const past = F.HEBREW_FLIGHT.replace(/2027/g, '2025').split('22/05').join('03/05');
    const [a] = analyze(past, [OLD, LONDON]);
    expect(a.trip.tripId).toBe('t-old');
  });

  it('flags a preferred trip whose dates do not fit', () => {
    const [a] = analyze(F.BOOKING_COM_HOTEL, [LONDON, OLD], { preferred: 't-old' });
    expect(a.trip.mismatchPreferred).toBe(true);
    expect(a.issues.map(i => i.code)).toContain('trip_mismatch');
    expect(a.autoSave).toBe(false);
  });

  it('round trip segments land in the same trip', () => {
    const res = analyze(F.ELAL_ROUND_TRIP, [LONDON]);
    expect(res.map(r => r.trip.tripId)).toEqual(['t-london', 't-london']);
    expect(res.every(r => r.autoSave)).toBe(true);
  });
});

describe('review rules', () => {
  it('never auto-saves cancellations, ambiguous dates, missing years or unclear prices', () => {
    for (const text of [F.CANCELLATION, F.AMBIGUOUS_US_DATE, F.MISSING_YEAR, F.EXPEDIA_PACKAGE]) {
      const res = analyze(text, [LONDON, ROME, trip('t-us', 'ארה"ב', '2027-03-01', '2027-05-30')]);
      expect(res.some(r => !r.autoSave)).toBe(true);
    }
    const [cancel] = analyze(F.CANCELLATION, [LONDON]);
    expect(cancel.autoSave).toBe(false);
    expect(cancel.issues.map(i => i.code)).toContain('cancellation');
  });

  it('missing essential field → review with the field highlighted', () => {
    const text = F.OPENTABLE.replace('Time: 8:30 PM\n', '');
    const [a] = analyze(text, [ROME]);
    expect(a.autoSave).toBe(false);
    expect(a.issues.find(i => i.field === 'time')?.code).toBe('missing');
  });
});

describe('duplicates and updates', () => {
  const existingFlight: Flight = {
    id: 'f1', tripId: 't-london', type: 'international', transportType: 'flight', airline: 'EL AL',
    departureAirport: 'TLV', arrivalAirport: 'LHR', departureDate: '2027-03-10', departureTime: '08:15',
    flightNumber: 'LY315', arrivalDate: '2027-03-10', arrivalTime: '11:55', price: '$1248.6', bookingReference: 'QX7P2L',
  };

  it('identical booking already in the trip → duplicate, not saved again', () => {
    const [a] = analyze(F.ELAL_ROUND_TRIP, [LONDON], { existing: { 't-london': { ...EMPTY, flights: [existingFlight] } } });
    expect(a.duplicate).toMatchObject({ kind: 'identical', id: 'f1' });
    expect(a.autoSave).toBe(false);
  });

  it('same booking with a changed time → update with a diff', () => {
    const [a] = analyze(F.ELAL_ROUND_TRIP, [LONDON], { existing: { 't-london': { ...EMPTY, flights: [{ ...existingFlight, departureTime: '07:00' }] } } });
    expect(a.duplicate?.kind).toBe('changed');
    expect(a.duplicate?.diffs).toEqual([expect.objectContaining({ field: 'departureTime', existing: '07:00', incoming: '08:15' })]);
    expect(a.issues.map(i => i.code)).toContain('update');
  });

  it('a manually entered hotel (no reference) is recognised as possibly the same booking', () => {
    const manual: Hotel = { id: 'h1', tripId: 't-london', city: 'London', hotelName: 'Sample Riverside', arrivalDate: '2027-03-10', departureDate: '2027-03-17' };
    const [a] = analyze(F.BOOKING_COM_HOTEL, [LONDON], { existing: { 't-london': { ...EMPTY, hotels: [manual] } } });
    expect(a.duplicate?.id).toBe('h1');
    expect(a.autoSave).toBe(false);
  });

  it('the same confirmation as e-mail text and as PDF text gives the same fingerprint', () => {
    const asPdfText = F.ELAL_ROUND_TRIP.replace('Dear Passenger,', 'E-TICKET RECEIPT\nPage 1 of 2');
    const fp1 = analyze(F.ELAL_ROUND_TRIP, [LONDON]).map(a => a.fingerprint);
    const fp2 = analyze(asPdfText, [LONDON]).map(a => a.fingerprint);
    expect(fp1).toEqual(fp2);
    expect(fp1[0]).toBe('flight|ly315|2027-03-10');
  });

  it('the same booking pasted twice in one import is only saved once', () => {
    const res = analyze(`${F.AIRBNB}\n----------\n${F.AIRBNB}`, [trip('t', 'מרסיי', '2027-07-01', '2027-07-08')]);
    expect(res.filter(r => r.autoSave)).toHaveLength(1);
  });
});

describe('expenses mapping', () => {
  it('round trip: price only on the first segment (no double counting)', () => {
    const [out, ret] = analyze(F.ELAL_ROUND_TRIP, [LONDON]);
    const b1 = toBooking(out.category, out.fields, { priceIncludedWith: out.priceIncludedWith });
    const b2 = toBooking(ret.category, ret.fields, { priceIncludedWith: ret.priceIncludedWith });
    expect(b1.booking.price).toBe('$1248.60');
    expect(b1.hasExpense).toBe(true);
    expect(b2.booking.price).toBeUndefined();
    expect(b2.hasExpense).toBe(false);
  });

  it('keeps total, deposit, paid and balance apart', () => {
    const [h] = analyze(F.HEBREW_HOTEL, [trip('t', 'ים המלח', '2027-04-14', '2027-04-16')]);
    const { booking } = toBooking(h.category, h.fields);
    expect(booking.price).toBe('₪2480');
    expect(booking.details).toMatchObject({ payment: { total: 2480, deposit: 500, paid: 500, balance: 1980, status: 'partial' } });
  });

  it('no currency → no expense created', () => {
    const { hasExpense, booking } = toBooking('hotel', { name: 'X', checkIn: '2027-01-01', checkOut: '2027-01-02', totalPrice: '100' });
    expect(hasExpense).toBe(false);
    expect(booking.price).toBeUndefined();
  });

  it('ferry and car rental go to the transport module with the right type', () => {
    const [ferry] = analyze(F.FERRY, []);
    expect(toBooking(ferry.category, ferry.fields).booking).toMatchObject({ transport_type: 'ferry', departure_airport: 'Piraeus' });
    const [car] = analyze(F.SIXT_CAR, []);
    expect(toBooking(car.category, car.fields).booking).toMatchObject({ transport_type: 'car', airline: 'Sixt', arrival_date: '2027-03-16' });
  });
});
