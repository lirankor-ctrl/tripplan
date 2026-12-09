// Database flow for the second manual-testing round: ski lesson + train are
// saved; the amended restaurant reservation updates the existing row only
// after approval, keeps the user's notes, and undo restores 19:30.

import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, bootDatabase, createUser, rpc } from './harness';
import * as M from '../fixtures/manual2';
import { extractBookings } from '@/lib/smart-import/extract';
import { analyzeCandidates } from '@/lib/smart-import/analyze';
import { buildCommitPayload, bookingFor } from '@/lib/smart-import/stored';
import { buildUpdatePatch } from '@/lib/smart-import/patches';
import { bookingExpense, sumByCurrency } from '@/lib/expenses';
import type { BookingDetails, BookingStatus, Trip } from '@/lib/types';
import type { ExistingBookings } from '@/lib/smart-import/duplicates';

const U = '55555555-5555-4555-8555-555555555555';
let db: PGlite;
let trip: Trip;
let req = 0;
const requestId = () => `00000000-0000-4000-8000-${String(++req).padStart(12, '0')}`;
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const q = <T>(sql: string, params: unknown[] = []) => asUser(db, U, async () => (await db.query<T>(sql, params)).rows);
type CommitResult = { import_id: string; items: Array<{ item_id: string; result: string }> };

async function existing(): Promise<ExistingBookings> {
  const restaurants = await q<Record<string, string>>(
    `select id, trip_id, name, city, date::text, time, price, booking_reference, notes from public.restaurants where trip_id = $1`, [trip.id]);
  const events = await q<Record<string, string>>(
    `select id, trip_id, name, city, date::text, time, price, booking_reference from public.events where trip_id = $1`, [trip.id]);
  const flights = await q<Record<string, string>>(
    `select id, trip_id, type, transport_type, airline, flight_number, departure_airport, arrival_airport, departure_date::text, departure_time, price, booking_reference from public.flights where trip_id = $1`, [trip.id]);
  return {
    hotels: [],
    restaurants: restaurants.map(r => ({ id: r.id, tripId: r.trip_id, name: r.name, city: r.city, date: r.date, time: r.time, price: r.price ?? undefined, bookingReference: r.booking_reference ?? undefined, notes: r.notes ?? undefined })),
    events: events.map(r => ({ id: r.id, tripId: r.trip_id, name: r.name, city: r.city, date: r.date, time: r.time, price: r.price ?? undefined, bookingReference: r.booking_reference ?? undefined })),
    flights: flights.map(r => ({ id: r.id, tripId: r.trip_id, type: r.type as 'international', transportType: r.transport_type as 'train', airline: r.airline, flightNumber: r.flight_number ?? undefined, departureAirport: r.departure_airport, arrivalAirport: r.arrival_airport, departureDate: r.departure_date, departureTime: r.departure_time, price: r.price ?? undefined, bookingReference: r.booking_reference ?? undefined })),
  };
}

async function importText(text: string) {
  const analyzed = analyzeCandidates({ extraction: extractBookings(text), trips: [trip], existingByTrip: { [trip.id]: await existing() } });
  const payload = buildCommitPayload({ requestId: requestId(), analyzed, source: { sha256: sha(text), rawText: text, description: 'manual2' } });
  const res = await asUser(db, U, () => rpc<CommitResult>(db, 'smart_import_commit', [payload]));
  return { analyzed, res };
}

async function tripExpenses() {
  const rows = await q<{ price: string | null; details: BookingDetails | null; booking_status: BookingStatus | null }>(
    `select price, details, booking_status from public.flights where trip_id = $1
     union all select price, details, booking_status from public.restaurants where trip_id = $1
     union all select price, details, booking_status from public.events where trip_id = $1`, [trip.id]);
  return sumByCurrency(rows.map(r => bookingExpense(r.price ?? undefined, r.details ?? undefined, r.booking_status ?? undefined)).filter(Boolean).map(e => e!.parsed));
}

beforeAll(async () => {
  db = await bootDatabase();
  await createUser(db, U);
  const id = await asUser(db, U, async () => (await db.query<{ id: string }>(
    `insert into public.trips (user_id, name, destination, start_date, end_date) values ($1,'סקי','Ischgl','2027-01-19','2027-01-28') returning id`, [U])).rows[0].id);
  trip = { id, name: 'סקי', destination: 'Ischgl', startDate: '2027-01-19', endDate: '2027-01-28', createdAt: '', updatedAt: '' };
});

describe('manual round 2 → database', () => {
  it('ski lesson → Activities with €240; train → Transport (train) with CHF 32', async () => {
    expect((await importText(M.SKI_LESSON)).res.items.map(i => i.result)).toEqual(['saved']);
    expect((await importText(M.TRAIN)).res.items.map(i => i.result)).toEqual(['saved']);
    const [ev] = await q<Record<string, unknown>>(`select name, date::text, time, price, provider, notes from public.events where trip_id = $1`, [trip.id]);
    expect(ev).toMatchObject({ name: 'Private ski lesson', date: '2027-01-21', time: '09:00', price: '€240', provider: 'Alpine Snow School' });
    expect(ev.notes).toContain('12:00');
    const [tr] = await q<Record<string, unknown>>(`select transport_type, airline, flight_number, departure_airport, arrival_airport, departure_time, arrival_time, price from public.flights where trip_id = $1`, [trip.id]);
    expect(tr).toMatchObject({ transport_type: 'train', airline: 'Swiss Example Rail', flight_number: 'IC 999', departure_airport: 'Zürich HB', arrival_airport: 'Zürich Flughafen', departure_time: '10:02', arrival_time: '10:14', price: 'CHF 32' });
  });

  let restaurantId: string;
  it('original reservation at 19:30 is saved; the user then adds a note', async () => {
    expect((await importText(M.RESTAURANT_ORIGINAL)).res.items.map(i => i.result)).toEqual(['saved']);
    const [r] = await q<{ id: string; time: string }>(`select id, time from public.restaurants where trip_id = $1`, [trip.id]);
    expect(r.time).toBe('19:30');
    restaurantId = r.id;
    await q(`update public.restaurants set notes = 'Window table please (my note)' where id = $1`, [restaurantId]);
  });

  let update: Awaited<ReturnType<typeof importText>>;
  it('the amendment waits for approval — nothing changes, nothing is duplicated', async () => {
    update = await importText(M.RESTAURANT_UPDATE);
    expect(update.res.items.map(i => i.result)).toEqual(['needs_review']);
    expect(update.analyzed[0].duplicate?.diffs.map(d => [d.field, d.existing, d.incoming])).toEqual([['time', '19:30', '20:30']]);
    const rows = await q<{ time: string }>(`select time from public.restaurants where trip_id = $1`, [trip.id]);
    expect(rows).toEqual([{ time: '19:30' }]);
  });

  it('approving updates the time only, keeps the note, adds no expense; both confirmations stay in history', async () => {
    const before = await tripExpenses();
    const a = update.analyzed[0];
    const p = bookingFor(a.category, a.fields, { details: a.details });
    const patch = buildUpdatePatch(a.duplicate!.diffs, p.booking, undefined);
    const r = await asUser(db, U, () => rpc<string>(db, 'smart_import_apply_update', [update.res.items[0].item_id, 'restaurants', restaurantId, patch, 'update']));
    expect(r).toBe('updated');
    const rows = await q<{ time: string; notes: string; price: string | null }>(`select time, notes, price from public.restaurants where trip_id = $1`, [trip.id]);
    expect(rows).toEqual([{ time: '20:30', notes: 'Window table please (my note)', price: null }]);
    expect(await tripExpenses()).toEqual(before);
    const imports = await q<{ id: string }>(`select id from public.smart_imports`);
    expect(imports.length).toBeGreaterThanOrEqual(4);
  });

  it('expenses: €240 + CHF 32 only (the reservations cost nothing)', async () => {
    expect(await tripExpenses()).toEqual(expect.arrayContaining([{ currency: '€', total: 240 }, { currency: 'CHF', total: 32 }]));
    expect(await tripExpenses()).toHaveLength(2);
  });

  it('re-importing the amendment is now a duplicate, and undo restores 19:30', async () => {
    const again = await importText(M.RESTAURANT_UPDATE);
    expect(again.res.items[0].result).toBe('duplicate');
    const r = await asUser(db, U, () => rpc<{ status: string }>(db, 'smart_import_revert', [update.res.import_id, false]));
    expect(r.status).toBe('reverted');
    const rows = await q<{ time: string; notes: string }>(`select time, notes from public.restaurants where trip_id = $1`, [trip.id]);
    expect(rows).toEqual([{ time: '19:30', notes: 'Window table please (my note)' }]);
  });
});
