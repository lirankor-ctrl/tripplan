// Regression tests for the three confirmation e-mails that failed in manual
// testing (anonymized copies in fixtures/gmail.ts).

import { describe, expect, it } from 'vitest';
import * as G from '../fixtures/gmail';
import { extractBookings } from '@/lib/smart-import/extract';
import { analyzeCandidates } from '@/lib/smart-import/analyze';
import { cleanEmailText } from '@/lib/smart-import/noise';
import { normalizeText, splitSegments } from '@/lib/smart-import/text';
import { findAmounts, parseAmountNumber, summarizePayment } from '@/lib/smart-import/money';
import { findDates } from '@/lib/smart-import/dates';
import { priceText, toBooking } from '@/lib/smart-import/toBooking';
import { bookingExpense } from '@/lib/expenses';
import type { ExistingBookings } from '@/lib/smart-import/duplicates';
import type { BookingDetails, Trip } from '@/lib/types';

const SKI: Trip = { id: 'ski', name: 'סקי 2027', destination: 'שווייץ ואוסטריה', startDate: '2027-01-19', endDate: '2027-01-28', createdAt: '', updatedAt: '' };
const EMPTY: ExistingBookings = { flights: [], hotels: [], restaurants: [], events: [] };
const analyze = (text: string, existing: ExistingBookings = EMPTY) =>
  analyzeCandidates({ extraction: extractBookings(text), trips: [SKI], existingByTrip: { ski: existing } });

describe('Gmail clean-up', () => {
  it('drops Gmail UI lines and the summary card, keeps subject and sender', () => {
    const c = cleanEmailText(normalizeText(G.GMAIL_ELAL));
    expect(c.subject).toBe('EXAMPLE/DANA: Your EL AL Booking Confirmation');
    expect(c.sender).toEqual({ name: 'ELAL Israel Airlines LTD', email: 'noreply@elal-ticketing.example' });
    for (const ui of ['דילוג לתוכן', 'label:', 'מתוך 60', 'נסרק על ידי Gmail', 'המידע נכון?', 'לפני יומיים']) {
      expect(c.text).not.toContain(ui);
    }
    // The smart card ("TLV 8:30 … ZRH 12:00 … LY347") is gone; the ticket table stays.
    expect(c.text).not.toMatch(/^TLV$/m);
    expect(c.text).toContain('TEL AVIV YAFO BEN GURION INTL');
  });

  it('removes HTML placeholders and turns meaningful icons into labels', () => {
    const c = cleanEmailText(normalizeText(G.GMAIL_SIXT + G.GMAIL_SEEKDA_HOTEL));
    for (const token of ['room-teaser', 'hotel-teaser', 'car-img', 'Confirmation-Banner', 'info-icon', 'mobile_frame']) {
      expect(c.text).not.toContain(token);
    }
    expect(c.text).toContain('Transmission: Automatic');
    expect(c.text).toContain('Passenger capacity: 5');
    expect(c.text).toContain('Luggage capacity: 5');
  });

  it('drops long legal notices, so their dates are never used', () => {
    const c = cleanEmailText(normalizeText(G.GMAIL_ELAL));
    expect(c.text).not.toMatch(/October 12, 2025/);
    expect(c.text).not.toMatch(/Warsaw Convention/);
  });

  it('an itinerary row "From : …" does not split one e-mail into two', () => {
    const c = cleanEmailText(normalizeText(G.GMAIL_ELAL));
    expect(splitSegments(c.text)).toHaveLength(1);
  });
});

describe('money: international formats and context', () => {
  it('Swiss apostrophe thousands separators', () => {
    expect(parseAmountNumber("1'360.87")).toBe(1360.87);
    expect(findAmounts(normalizeText('Total (incl. tax)\tCHF 1’360.87'))[0]).toMatchObject({ amount: 1360.87, currency: 'CHF', kind: 'total' });
    expect(parseAmountNumber('1.234,56')).toBe(1234.56);
    expect(parseAmountNumber('1 234')).toBe(1234);
  });

  it('a stated grand total wins over line items', () => {
    const p = summarizePayment(normalizeText('Payment details\nRental (7 days)\tCHF 821.56\nAll Inclusive Protection\tCHF 237.29\nTotal (incl. tax)\tCHF 1’360.87'));
    expect(p.total).toBe(1360.87);
    expect(p.uncertain).toBeUndefined();
  });

  it('refundable deposit holds, nightly rates and cancellation penalties are never totals', () => {
    const p = summarizePayment(normalizeText([
      'Total Price\tEUR 900.00',
      'Refundable deposit hold', 'At pickup, a EUR 300 deposit is held on your card. This is not a charge.',
      '1/19/27', 'EUR 150.00',
      'Cancellation policy', 'within 30 days before arrival 70 %', 'EUR 630.00',
    ].join('\n')));
    expect(p.total).toBe(900);
    expect(p.securityDeposit?.amount).toBe(300);
    expect(p.deposit).toBeUndefined();
    expect(p.uncertain).toBeUndefined();
  });

  it('points + cash: the cash is the expense, the fare is only a valuation', () => {
    const p = summarizePayment(normalizeText('total cost for passenger: 66567 matmid points + usd1252.60\nFare:\tUSD 1615.00\nTotal Amount:\tUSD 1696.38'));
    expect(p).toMatchObject({ total: 1252.6, currency: '$', points: 66567, pointsProgram: 'Matmid', fareValue: 1696.38, uncertain: 'payment_unclear' });
  });

  it('compact airline dates', () => {
    expect(findDates('19Jan2027', null)[0].iso).toBe('2027-01-19');
    expect(findDates('28JAN2027', null)[0].iso).toBe('2027-01-28');
  });
});

describe('SIXT car rental', () => {
  const [car] = extractBookings(G.GMAIL_SIXT).candidates;

  it('is one car rental with the stated total, not the base rental', () => {
    expect(extractBookings(G.GMAIL_SIXT).candidates).toHaveLength(1);
    expect(car.category).toBe('car_rental');
    expect(car.fields).toMatchObject({ totalPrice: '1360.87', currency: 'CHF', bookingReference: '5550001234' });
    expect(car.uncertain.totalPrice).toBeUndefined();
  });

  it('extracts the rental details', () => {
    expect(car.fields).toMatchObject({
      company: 'SIXT', vehicle: 'Premium Elite SUV', models: 'Volvo XC60, BMW X3, Mercedes-Benz GLC or similar',
      transmission: 'Automatic', passengerCapacity: '5', luggageCapacity: '5',
      pickupDate: '2027-01-19', pickupTime: '12:00', returnDate: '2027-01-26', returnTime: '10:00',
      pickupLocation: 'Zurich Airport (Kloten) - Car Rental Center, level 1',
      insurance: 'All Inclusive Protection', deductible: 'No deductible', mileage: 'Unlimited',
      rentalDays: '7', freeCancellationUntil: '2027-01-19', securityDeposit: '500',
    });
    expect(car.fields.vehicle).not.toBe('img');
  });

  it('confirmed inclusions vs. offered upsells (cross-border is NOT purchased)', () => {
    expect(car.details?.inclusions).toEqual(expect.arrayContaining(['Third party insurance', 'Unlimited kilometers']));
    expect(car.details?.offers).toEqual(expect.arrayContaining(['cross-border driving', 'prepaid fuel']));
    expect(JSON.stringify(car.details?.inclusions)).not.toMatch(/cross-border/i);
    expect(car.fields.insurance).not.toMatch(/cross-border/i);
  });

  it('expense is CHF 1360.87; the CHF 500 hold is shown but never counted', () => {
    const p = toBooking('car_rental', car.fields, { details: car.details });
    expect(p.booking.price).toBe('CHF 1360.87');
    const d = p.booking.details as BookingDetails;
    expect(d.payment).toMatchObject({ total: 1360.87, securityDeposit: 500 });
    expect(d.payment?.deposit).toBeUndefined();
    const e = bookingExpense(p.booking.price as string, d, 'confirmed');
    expect(e?.parsed.amount).toBe(1360.87);
    expect(e?.breakdown?.join(' ')).toContain('פיקדון מוחזר');
  });

  it('a clean, explicit car rental is saved automatically', () => {
    const [a] = analyze(G.GMAIL_SIXT);
    expect(a.issues).toEqual([]);
    expect(a.autoSave).toBe(true);
  });
});

describe('Seekda hotel', () => {
  const [hotel] = extractBookings(G.GMAIL_SEEKDA_HOTEL).candidates;

  it('official name, rooms vs guests, room name and type — no placeholders', () => {
    expect(hotel.fields).toMatchObject({
      name: 'ALPENGLOW ARTHOTEL Adults Only', rooms: '1', guests: '2', guestsDetail: '2 adults', nights: '6',
      roomName: 'Panorama Suite', roomType: 'Suite, non-smoking', checkIn: '2027-01-19', checkOut: '2027-01-25',
      checkInTime: '15:00', checkOutTime: '11:00', mealPlan: 'Breakfast', bookingReference: 'TST4K2Q9Z7HB',
    });
    expect(JSON.stringify(hotel.fields)).not.toMatch(/teaser|img|icon/);
  });

  it('hotel address and contacts come from the hotel block, never from the guest details', () => {
    expect(hotel.fields).toMatchObject({
      address: 'Testbahnweg 9, 6561 Ischgl, Tirol, Austria', city: 'Ischgl', phone: '+43 5555 0100',
      website: 'https://www.alpenglow.example/',
    });
    expect(JSON.stringify(hotel.fields)).not.toContain('Example Street');
    expect(JSON.stringify(hotel.fields)).not.toContain('+972');
  });

  it('important amenities', () => {
    expect(hotel.fields.amenities?.split(', ')).toEqual(expect.arrayContaining(['Mountain view', 'Balcony', 'Parking']));
  });

  it('structured cancellation tiers instead of the introductory sentence', () => {
    expect(hotel.details?.cancellationTiers).toEqual([
      expect.objectContaining({ from: '2026-12-06', percent: 40, amount: 4464, currency: '€' }),
      expect.objectContaining({ from: '2026-12-19', percent: 70, amount: 7812, currency: '€' }),
      expect.objectContaining({ from: '2027-01-11', percent: 90, amount: 10044, currency: '€' }),
    ]);
    expect(hotel.fields.cancellationPolicy).not.toMatch(/following cancellation charges/i);
    expect((hotel.details?.cancellationNotes as string[])[0]).toMatch(/5% of the amount paid by card/);
  });

  it('payment: total, prepayment, balance and visitor\'s tax — prepayment is not assumed charged', () => {
    expect(hotel.fields).toMatchObject({ totalPrice: '11160', currency: '€', deposit: '10044', balanceDue: '1116', extraCharges: '48', extraChargesLabel: "Visitor's Tax" });
    expect(hotel.fields.paidAmount).toBeUndefined();
    expect(hotel.fields.paymentStatus).toBeUndefined();
    expect(hotel.uncertain).toEqual({});
  });

  it('expected expense is €11208, counted once, with a transparent breakdown', () => {
    expect(priceText(hotel.fields)).toBe('€11208');
    const p = toBooking('hotel', hotel.fields, { details: hotel.details });
    const e = bookingExpense(p.booking.price as string, p.booking.details as BookingDetails, 'confirmed');
    expect(e?.parsed.amount).toBe(11208);
    expect(e?.breakdown?.[0]).toBe("מחיר ההזמנה €11160 + Visitor's Tax €48");
    expect(e?.breakdown?.join(' ')).toContain('מקדמה €10044');
  });

  it('cancellation penalties are not costs unless the booking is cancelled', () => {
    const p = toBooking('hotel', hotel.fields, { details: hotel.details });
    const e = bookingExpense(p.booking.price as string, p.booking.details as BookingDetails, 'confirmed');
    expect(e?.parsed.amount).not.toBe(11208 + 4464);
  });
});

describe('EL AL e-ticket receipt', () => {
  const result = extractBookings(G.GMAIL_ELAL);
  const [out, back] = result.candidates;

  it('two flight segments, nothing else (no activity, no EMD "flight")', () => {
    expect(result.candidates.map(c => c.category)).toEqual(['flight', 'flight']);
    expect(result.segmentCount).toBe(1);
  });

  it('outbound LY347 TLV → ZRH with local times, terminal, class, seat, baggage, status', () => {
    expect(out.fields).toMatchObject({
      flightNumber: 'LY347', carrier: 'EL AL', from: 'TLV', to: 'ZRH',
      fromName: 'TEL AVIV YAFO BEN GURION INTL', toName: 'ZURICH ZURICH AIRPORT',
      departureDate: '2027-01-19', departureTime: '08:30', arrivalDate: '2027-01-19', arrivalTime: '12:00',
      terminal: '3', cabinClass: 'Business Classic (D)', seats: '04H', baggage: '2PC', segmentStatus: 'confirmed', duration: '04:30',
      bookingReference: 'ZXQWPA',
    });
    expect(out.fields.arrivalTerminal).toBeUndefined();
  });

  it('return LY348 ZRH → TLV, arrival terminal 3', () => {
    expect(back.fields).toMatchObject({
      flightNumber: 'LY348', from: 'ZRH', to: 'TLV', departureDate: '2027-01-28', departureTime: '13:40',
      arrivalDate: '2027-01-28', arrivalTime: '18:35', arrivalTerminal: '3', cabinClass: 'Business Classic (Z)', seats: '03H',
      bookingReference: 'ZXQWPA',
    });
    expect(back.fields.terminal).toBeUndefined();
  });

  it('one booking: price on the first segment only, cash part of a points payment', () => {
    expect(out.groupKey).toBe(back.groupKey);
    expect(back.priceIncludedWith).toBe(out.key);
    expect(back.fields.totalPrice).toBeUndefined();
    expect(out.fields).toMatchObject({ totalPrice: '1252.6', currency: '$', points: '66567', pointsProgram: 'Matmid', fareValue: '1696.38' });
  });

  it('the EMD service is reported, never added to the expense', () => {
    expect(out.fields).toMatchObject({ ancillaryAmount: '50', ancillaryDescription: 'El Al Protect Vchr' });
    const p = toBooking('flight', out.fields, { details: out.details });
    expect(p.booking.price).toBe('$1252.60');
    const e = bookingExpense(p.booking.price as string, p.booking.details as BookingDetails, 'confirmed');
    expect(e?.parsed.amount).toBe(1252.6);
    expect(e?.points).toEqual({ amount: 66567, program: 'Matmid' });
    expect(e?.breakdown?.join(' ')).toMatch(/El Al Protect Vchr \$50 \(לא נספר/);
  });

  it('ambiguous payment → both segments go to review (never half a booking saved)', () => {
    const analyzed = analyze(G.GMAIL_ELAL);
    expect(analyzed.map(a => a.autoSave)).toEqual([false, false]);
    expect(analyzed[0].issues.some(i => i.code === 'payment_unclear')).toBe(true);
    expect(analyzed[0].trip.status).toBe('matched');
  });
});

describe('re-import', () => {
  it('re-importing the same hotel after saving is a duplicate, not a second expense', () => {
    const [first] = analyze(G.GMAIL_SEEKDA_HOTEL);
    const saved = toBooking('hotel', first.fields, { details: first.details }).booking;
    const existing: ExistingBookings = {
      ...EMPTY,
      hotels: [{
        id: 'h1', tripId: 'ski', hotelName: saved.hotel_name as string, city: saved.city as string,
        arrivalDate: saved.arrival_date as string, departureDate: saved.departure_date as string,
        price: saved.price as string, bookingReference: saved.booking_reference as string,
      }],
    };
    const [again] = analyze(G.GMAIL_SEEKDA_HOTEL, existing);
    expect(again.duplicate?.kind).toBe('identical');
    expect(again.autoSave).toBe(false);
  });
});
