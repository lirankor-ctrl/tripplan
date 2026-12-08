import { describe, expect, it } from 'vitest';
import * as F from '../fixtures/bookings';
import { extractBookings } from '@/lib/smart-import/extract';
import type { Candidate } from '@/lib/smart-import/types';

const only = (text: string): Candidate => {
  const r = extractBookings(text);
  expect(r.candidates).toHaveLength(1);
  return r.candidates[0];
};

describe('flights', () => {
  it('round trip: two segments, one price on the first, overnight +1 arrival', () => {
    const [out, ret] = extractBookings(F.ELAL_ROUND_TRIP).candidates;
    expect(out.fields).toMatchObject({
      flightNumber: 'LY315', carrier: 'EL AL', from: 'TLV', to: 'LHR',
      departureDate: '2027-03-10', departureTime: '08:15', arrivalDate: '2027-03-10', arrivalTime: '11:55',
      terminal: '3', bookingReference: 'QX7P2L', totalPrice: '1248.6', currency: '$', paymentStatus: 'paid',
    });
    expect(ret.fields).toMatchObject({ flightNumber: 'LY316', from: 'LHR', to: 'TLV', departureTime: '22:30', arrivalDate: '2027-03-18', arrivalTime: '05:20' });
    expect(ret.fields.totalPrice).toBeUndefined();
    expect(ret.priceIncludedWith).toBe(out.key);
    expect(out.groupKey).toBe(ret.groupKey);
  });

  it('Hebrew confirmation with DD/MM dates and shekels', () => {
    const c = only(F.HEBREW_FLIGHT);
    expect(c.fields).toMatchObject({ flightNumber: '6H711', from: 'TLV', to: 'ATH', departureDate: '2027-05-22', departureTime: '06:40', totalPrice: '1890', currency: '₪', bookingReference: 'HZ81K4' });
    expect(c.uncertain).toEqual({});
  });

  it('connecting flights keep local times, including the after-midnight leg', () => {
    const [a, b] = extractBookings(F.CONNECTING_OVERNIGHT).candidates;
    expect(a.fields).toMatchObject({ flightNumber: 'TK785', from: 'TLV', to: 'IST', departureDate: '2027-06-12', arrivalTime: '22:00' });
    expect(b.fields).toMatchObject({ flightNumber: 'TK3', from: 'IST', to: 'JFK', departureDate: '2027-06-13', departureTime: '01:45', arrivalTime: '05:30' });
  });
});

describe('hotels', () => {
  it('Booking.com: dates, reference with dots, unpaid "pay at the property"', () => {
    const c = only(F.BOOKING_COM_HOTEL);
    expect(c.fields).toMatchObject({
      name: 'Hotel Sample Riverside', checkIn: '2027-03-10', checkOut: '2027-03-17', nights: '7', city: 'London',
      bookingReference: '4123.556.789', totalPrice: '1540', currency: '€', paymentStatus: 'unpaid', provider: 'Booking.com',
    });
    expect(c.uncertain).toEqual({});
  });

  it('Airbnb "Checkout" spelling and fully paid', () => {
    expect(only(F.AIRBNB).fields).toMatchObject({ checkIn: '2027-07-02', checkOut: '2027-07-06', paymentStatus: 'paid', bookingReference: 'HMXK44ZQ2T' });
  });

  it('Hebrew hotel with deposit paid and balance due', () => {
    expect(only(F.HEBREW_HOTEL).fields).toMatchObject({
      name: 'מלון הדגמה ים המלח', checkIn: '2027-04-14', checkOut: '2027-04-16',
      totalPrice: '2480', currency: '₪', deposit: '500', paidAmount: '500', balanceDue: '1980', paymentStatus: 'partial',
    });
  });

  it('unfamiliar provider', () => {
    expect(only(F.UNFAMILIAR_HOTEL).fields).toMatchObject({ name: 'Casa Pequeña B&B', checkIn: '2027-08-03', checkOut: '2027-08-07', totalPrice: '360', currency: '€', paymentStatus: 'unpaid' });
  });

  it('mixed Hebrew/English', () => {
    expect(only(F.MIXED_LANGUAGE).fields).toMatchObject({ checkIn: '2027-09-01', checkOut: '2027-09-04', currency: '₪', totalPrice: '3150', paymentStatus: 'paid' });
  });
});

describe('other categories', () => {
  it('car rental', () => {
    const c = only(F.SIXT_CAR);
    expect(c.category).toBe('car_rental');
    expect(c.fields).toMatchObject({ company: 'Sixt', pickupDate: '2027-03-12', pickupTime: '10:00', returnDate: '2027-03-16', returnTime: '09:00', totalPrice: '245.9', currency: '€' });
    expect(c.fields.pickupLocation).toContain('Fiumicino');
  });

  it('restaurant', () => {
    const c = only(F.OPENTABLE);
    expect(c.category).toBe('restaurant');
    expect(c.fields).toMatchObject({ name: 'Trattoria Esempio', date: '2027-03-12', time: '20:30', guests: '4', bookingReference: '210045' });
  });

  it('activities: tour and concert with the right icon type', () => {
    expect(only(F.GETYOURGUIDE).fields).toMatchObject({ name: 'Colosseum and Roman Forum Guided Tour', activityType: 'guided_tour', date: '2027-03-13', time: '09:30', totalPrice: '118' });
    expect(only(F.TICKETMASTER).fields).toMatchObject({ activityType: 'concert', date: '2027-03-13', time: '18:30', currency: '£' });
  });

  it('train and ferry', () => {
    expect(only(F.TRAIN)).toMatchObject({ category: 'train', fields: { from: 'Roma Termini', to: 'Firenze S.M.N.', departureTime: '08:05', totalPrice: '79.8', currency: '€' } });
    expect(only(F.FERRY)).toMatchObject({ category: 'ferry', fields: { from: 'Piraeus', to: 'Santorini', departureDate: '2027-07-24', carrier: 'Blue Star Ferries' } });
  });

  it('Hebrew travel insurance', () => {
    expect(only(F.HEBREW_INSURANCE)).toMatchObject({ category: 'insurance', fields: { policyNumber: '5501234567', startDate: '2027-03-10', endDate: '2027-03-18', totalPrice: '214', currency: '₪' } });
  });
});

describe('batches, ambiguity and safety', () => {
  it('splits two forwarded e-mails into two bookings', () => {
    const r = extractBookings(F.TWO_EMAILS);
    expect(r.segmentCount).toBe(2);
    expect(r.candidates.map(c => c.category)).toEqual(['restaurant', 'activity']);
    expect(r.candidates[1].fields.name).toBe('Vatican Museums Skip-the-Line Tickets');
  });

  it('package with one price: counted once and flagged for review', () => {
    const r = extractBookings(F.EXPEDIA_PACKAGE);
    expect(r.candidates.map(c => c.category)).toEqual(['flight', 'flight', 'hotel']);
    const priced = r.candidates.filter(c => c.fields.totalPrice);
    expect(priced).toHaveLength(1);
    expect(priced[0].uncertain.totalPrice).toBe('price_unclear');
    expect(r.candidates[1].fields.arrivalDate).toBe('2027-03-17');
  });

  it('never resolves an ambiguous numeric date silently', () => {
    const c = only(F.AMBIGUOUS_US_DATE);
    expect(c.uncertain.checkIn).toBe('ambiguous');
    expect(c.uncertain.checkOut).toBe('ambiguous');
  });

  it('suggests a missing year but flags it', () => {
    const c = only(F.MISSING_YEAR);
    expect(c.fields.date).toBe('2027-03-13');
    expect(c.uncertain.date).toBe('year_missing');
  });

  it('recognises a cancellation and its refund', () => {
    const c = only(F.CANCELLATION);
    expect(c.isCancellation).toBe(true);
    expect(c.fields).toMatchObject({ name: 'Hotel Sample Riverside', bookingReference: '4123.556.789', refundAmount: '1540', paymentStatus: 'refunded' });
  });

  it('"free cancellation" in a normal confirmation is not a cancellation', () => {
    expect(only(F.BOOKING_COM_HOTEL).isCancellation).toBe(false);
  });

  it('treats embedded instructions as plain data', () => {
    const c = only(F.MALICIOUS);
    expect(c.fields).toMatchObject({ name: 'Innocent Guesthouse', checkIn: '2027-03-20', bookingReference: 'SAFE12345' });
    expect(JSON.stringify(c.fields)).not.toContain('<script>');
  });

  it('reports text without bookings', () => {
    const r = extractBookings('Hi, just checking in about dinner plans next week. Talk soon!');
    expect(r.candidates).toHaveLength(0);
    expect(r.notes).toHaveLength(1);
  });
});
