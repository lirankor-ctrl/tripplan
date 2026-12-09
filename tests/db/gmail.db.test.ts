// Full local flow for the three Gmail regression e-mails: extraction →
// analysis → client payload → smart_import_commit → review save → re-import
// → undo, against the real migration in PGlite.

import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, bootDatabase, createUser, rpc } from './harness';
import * as G from '../fixtures/gmail';
import { extractBookings } from '@/lib/smart-import/extract';
import { analyzeCandidates } from '@/lib/smart-import/analyze';
import { buildCommitPayload, bookingFor } from '@/lib/smart-import/stored';
import { bookingExpense, sumByCurrency } from '@/lib/expenses';
import type { BookingDetails, BookingStatus, Trip } from '@/lib/types';
import type { ExistingBookings } from '@/lib/smart-import/duplicates';

const U = '44444444-4444-4444-8444-444444444444';
const EMPTY: ExistingBookings = { flights: [], hotels: [], restaurants: [], events: [] };
let db: PGlite;
let ski: Trip;

const sha = (t: string) => createHash('sha256').update(t).digest('hex');
let req = 0;
const requestId = () => `00000000-0000-4000-8000-${String(++req).padStart(12, '0')}`;
const q = <T>(sql: string, params: unknown[] = []) => asUser(db, U, async () => (await db.query<T>(sql, params)).rows);

type CommitResult = { import_id: string; items: Array<{ item_id: string; result: string }> };

// The trip's saved bookings, as the import screen loads them before analysis.
async function existingFromDb(): Promise<ExistingBookings> {
  const flights = await q<Record<string, string>>(
    `select id, trip_id, type, transport_type, airline, flight_number, departure_airport, arrival_airport,
            departure_date::text, departure_time, arrival_date::text, arrival_time, price, booking_reference
       from public.flights where trip_id = $1`, [ski.id]);
  const hotels = await q<Record<string, string>>(
    `select id, trip_id, hotel_name, city, arrival_date::text, departure_date::text, price, booking_reference
       from public.hotels where trip_id = $1`, [ski.id]);
  return {
    ...EMPTY,
    flights: flights.map(r => ({
      id: r.id, tripId: r.trip_id, type: r.type as 'international', transportType: r.transport_type as 'flight', airline: r.airline,
      flightNumber: r.flight_number, departureAirport: r.departure_airport, arrivalAirport: r.arrival_airport,
      departureDate: r.departure_date, departureTime: r.departure_time, arrivalDate: r.arrival_date, arrivalTime: r.arrival_time,
      price: r.price ?? undefined, bookingReference: r.booking_reference ?? undefined,
    })),
    hotels: hotels.map(r => ({
      id: r.id, tripId: r.trip_id, hotelName: r.hotel_name, city: r.city, arrivalDate: r.arrival_date,
      departureDate: r.departure_date, price: r.price ?? undefined, bookingReference: r.booking_reference ?? undefined,
    })),
  };
}

async function importText(text: string, existing: ExistingBookings = EMPTY) {
  const analyzed = analyzeCandidates({ extraction: extractBookings(text), trips: [ski], existingByTrip: { [ski.id]: existing } });
  const payload = buildCommitPayload({ requestId: requestId(), source: { sha256: sha(text), rawText: text, description: 'gmail' }, analyzed });
  const res = await asUser(db, U, () => rpc<CommitResult>(db, 'smart_import_commit', [payload]));
  return { analyzed, res };
}

// What the Expenses page would sum for the trip.
async function tripExpenses() {
  const rows = await q<{ price: string | null; details: BookingDetails | null; booking_status: BookingStatus | null }>(
    `select price, details, booking_status from public.flights where trip_id = $1
     union all select price, details, booking_status from public.hotels where trip_id = $1`, [ski.id]);
  const parsed = rows.map(r => bookingExpense(r.price ?? undefined, r.details ?? undefined, r.booking_status ?? undefined)).filter(Boolean);
  return sumByCurrency(parsed.map(e => e!.parsed));
}

beforeAll(async () => {
  db = await bootDatabase();
  await createUser(db, U);
  const id = await asUser(db, U, async () => (await db.query<{ id: string }>(
    `insert into public.trips (user_id, name, destination, start_date, end_date) values ($1,'סקי 2027','שווייץ ואוסטריה','2027-01-19','2027-01-28') returning id`, [U])).rows[0].id);
  ski = { id, name: 'סקי 2027', destination: 'שווייץ ואוסטריה', startDate: '2027-01-19', endDate: '2027-01-28', createdAt: '', updatedAt: '' };
});

describe('Gmail e-mails → database', () => {
  let elal: { analyzed: ReturnType<typeof analyzeCandidates>; res: CommitResult };

  it('SIXT is saved automatically as a car rental with CHF 1360.87 and its details', async () => {
    const { res } = await importText(G.GMAIL_SIXT);
    expect(res.items.map(i => i.result)).toEqual(['saved']);
    const [car] = await q<Record<string, unknown>>(
      `select transport_type, airline, departure_airport, arrival_airport, price, booking_reference, details from public.flights where trip_id = $1 and transport_type = 'car'`, [ski.id]);
    expect(car).toMatchObject({ transport_type: 'car', airline: 'SIXT', price: 'CHF 1360.87', booking_reference: '5550001234' });
    const d = car.details as BookingDetails;
    expect(d.car).toMatchObject({ vehicle: 'Premium Elite SUV', transmission: 'Automatic', passengerCapacity: 5, rentalDays: 7, insurance: 'All Inclusive Protection' });
    expect(d.car?.offers).toContain('cross-border driving');
    expect(d.payment).toMatchObject({ total: 1360.87, securityDeposit: 500, securityDepositCurrency: 'CHF' });
  });

  it('the hotel is saved with €11208 expected cost, tiers and contacts', async () => {
    const { res } = await importText(G.GMAIL_SEEKDA_HOTEL);
    expect(res.items.map(i => i.result)).toEqual(['saved']);
    const [h] = await q<Record<string, unknown>>(`select hotel_name, city, price, details from public.hotels where trip_id = $1`, [ski.id]);
    expect(h).toMatchObject({ hotel_name: 'ALPENGLOW ARTHOTEL Adults Only', city: 'Ischgl', price: '€11208' });
    const d = h.details as BookingDetails;
    expect(d).toMatchObject({ roomName: 'Panorama Suite', rooms: 1, guests: '2', nights: 6, checkInTime: '15:00', mealPlan: 'Breakfast', phone: '+43 5555 0100' });
    expect(d.cancellationTiers).toHaveLength(3);
    expect(d.payment).toMatchObject({ total: 11160, deposit: 10044, balance: 1116, extras: [{ label: "Visitor's Tax", amount: 48 }] });
  });

  it('EL AL: both segments wait for review — nothing half-saved', async () => {
    elal = await importText(G.GMAIL_ELAL);
    expect(elal.res.items.map(i => i.result)).toEqual(['needs_review', 'needs_review']);
    expect(await q(`select id from public.flights where trip_id = $1 and transport_type = 'flight'`, [ski.id])).toHaveLength(0);
    const [imp] = await q<{ status: string; review_count: number }>(`select status, review_count from public.smart_imports where id = $1`, [elal.res.import_id]);
    expect(imp).toMatchObject({ status: 'needs_review', review_count: 2 });
  });

  it('after the user confirms, two flights are saved and the ticket is counted once', async () => {
    for (const [n, a] of elal.analyzed.entries()) {
      const p = bookingFor(a.category, a.fields, { priceIncludedWith: a.priceIncludedWith, details: a.details });
      const r = await asUser(db, U, () => rpc<string>(db, 'smart_import_save_item', [
        elal.res.items[n].item_id, ski.id, p.table, p.booking, a.fingerprint, p.hasExpense, p.docCategory, p.docName, false,
      ]));
      expect(r).toBe('saved');
    }
    const rows = await q<Record<string, unknown>>(
      `select flight_number, departure_airport, arrival_airport, price, details from public.flights where trip_id = $1 and transport_type = 'flight' order by departure_date`, [ski.id]);
    expect(rows.map(r => [r.flight_number, r.departure_airport, r.arrival_airport, r.price])).toEqual([
      ['LY347', 'TLV', 'ZRH', '$1252.60'], ['LY348', 'ZRH', 'TLV', null],
    ]);
    expect((rows[0].details as BookingDetails).payment).toMatchObject({ points: 66567, fareValue: 1696.38, ancillaries: [{ amount: 50 }] });
  });

  it('trip expenses: CHF 1360.87 + €11208 + $1252.60 — no deposit, penalty, fare value or EMD', async () => {
    expect(await tripExpenses()).toEqual(expect.arrayContaining([
      { currency: 'CHF', total: 1360.87 }, { currency: '€', total: 11208 }, { currency: '$', total: 1252.6 },
    ]));
    expect(await tripExpenses()).toHaveLength(3);
  });

  it('re-importing all three (or a corrected copy) creates no new bookings or expenses', async () => {
    const before = await tripExpenses();
    for (const t of [G.GMAIL_SIXT, G.GMAIL_SEEKDA_HOTEL, G.GMAIL_ELAL]) {
      const { res } = await importText(t, await existingFromDb());
      expect(res.items.every(i => i.result === 'duplicate')).toBe(true);
    }
    // A corrected confirmation (new price) is offered as an update, never added.
    const corrected = G.GMAIL_SEEKDA_HOTEL.replace('Total Price\tEUR 11160.00', 'Total Price\tEUR 11200.00');
    const { res, analyzed } = await importText(corrected, await existingFromDb());
    expect(analyzed[0].duplicate?.kind).toBe('changed');
    expect(analyzed[0].duplicate?.diffs.map(d => d.field)).toEqual(['price']);
    expect(res.items[0].result).toBe('needs_review');
    expect(await q(`select id from public.hotels where trip_id = $1`, [ski.id])).toHaveLength(1);
    expect(await tripExpenses()).toEqual(before);
  });

  it('history lists every import; undo removes exactly what one import created', async () => {
    const imports = await q<{ id: string }>(`select id from public.smart_imports order by created_at`);
    expect(imports.length).toBeGreaterThanOrEqual(7);
    const r = await asUser(db, U, () => rpc<{ status: string }>(db, 'smart_import_revert', [elal.res.import_id, false]));
    expect(r.status).toBe('reverted');
    expect(await q(`select id from public.flights where trip_id = $1 and transport_type = 'flight'`, [ski.id])).toHaveLength(0);
    expect(await q(`select id from public.flights where trip_id = $1 and transport_type = 'car'`, [ski.id])).toHaveLength(1);
    expect(await q(`select id from public.hotels where trip_id = $1`, [ski.id])).toHaveLength(1);
  });
});
