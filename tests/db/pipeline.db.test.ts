// End to end: synthetic e-mail → extraction → analysis → the exact client
// payload → smart_import_commit in a real Postgres (PGlite). Proves the
// client and the database agree on the payload shape.

import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, bootDatabase, createUser, rpc } from './harness';
import * as F from '../fixtures/bookings';
import { extractBookings } from '@/lib/smart-import/extract';
import { analyzeCandidates } from '@/lib/smart-import/analyze';
import { buildCommitPayload, bookingFor } from '@/lib/smart-import/stored';
import type { Trip } from '@/lib/types';
import type { ExistingBookings } from '@/lib/smart-import/duplicates';

const U = '33333333-3333-4333-8333-333333333333';
const EMPTY: ExistingBookings = { flights: [], hotels: [], restaurants: [], events: [] };
let db: PGlite;
let london: Trip;
let rome: Trip;

const sha = (t: string) => createHash('sha256').update(t).digest('hex');
let req = 0;
const requestId = () => `00000000-0000-4000-8000-${String(++req).padStart(12, '0')}`;

async function makeTrip(name: string, destination: string, start: string, end: string): Promise<Trip> {
  const id = await asUser(db, U, async () => (await db.query<{ id: string }>(
    `insert into public.trips (user_id, name, destination, start_date, end_date) values ($1,$2,$3,$4,$5) returning id`,
    [U, name, destination, start, end])).rows[0].id);
  return { id, name, destination, startDate: start, endDate: end, createdAt: '', updatedAt: '' };
}

async function importText(text: string, preferredTripId?: string) {
  const analyzed = analyzeCandidates({
    extraction: extractBookings(text), trips: [london, rome], preferredTripId,
    existingByTrip: { [london.id]: EMPTY, [rome.id]: EMPTY },
  });
  const payload = buildCommitPayload({ requestId: requestId(), preferredTripId, source: { sha256: sha(text), rawText: text, description: 'test' }, analyzed });
  const res = await asUser(db, U, () => rpc<{ import_id: string; items: Array<{ item_id: string; result: string }> }>(db, 'smart_import_commit', [payload]));
  return { analyzed, payload, res };
}

const q = <T>(sql: string, params: unknown[] = []) => asUser(db, U, async () => (await db.query<T>(sql, params)).rows);

beforeAll(async () => {
  db = await bootDatabase();
  await createUser(db, U);
  london = await makeTrip('לונדון 2027', 'לונדון', '2027-03-10', '2027-03-17');
  rome = await makeTrip('רומא', 'רומא', '2027-03-11', '2027-03-16');
});

describe('client payload → database', () => {
  it('round-trip flight: both segments saved, price stored once', async () => {
    const { res } = await importText(F.ELAL_ROUND_TRIP);
    expect(res.items.map(i => i.result)).toEqual(['saved', 'saved']);
    const rows = await q<Record<string, unknown>>(
      `select flight_number, departure_date, arrival_date::text as arrival_date, arrival_time, price, booking_reference, details from public.flights where trip_id = $1 order by departure_date`, [london.id]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ flight_number: 'LY315', price: '$1248.60', booking_reference: 'QX7P2L' });
    expect(rows[1]).toMatchObject({ flight_number: 'LY316', arrival_time: '05:20', price: null });
    expect(rows[1].arrival_date).toBe('2027-03-18');
    expect((rows[1].details as Record<string, unknown>).priceIncludedWith).toBeTruthy();
    const docs = await q(`select id from public.trip_documents where trip_id = $1`, [london.id]);
    expect(docs).toHaveLength(1);
  });

  it('re-importing the same e-mail creates nothing new', async () => {
    const { res } = await importText(F.ELAL_ROUND_TRIP);
    expect(res.items.map(i => i.result)).toEqual(['duplicate', 'duplicate']);
    const rows = await q(`select id from public.flights where trip_id = $1`, [london.id]);
    expect(rows).toHaveLength(2);
  });

  it('hotel with deposit/balance: price + payment details saved', async () => {
    const { res } = await importText(F.BOOKING_COM_HOTEL);
    expect(res.items[0].result).toBe('saved');
    const [h] = await q<Record<string, unknown>>(`select hotel_name, price, details, booking_reference, provider from public.hotels where trip_id = $1`, [london.id]);
    expect(h).toMatchObject({ hotel_name: 'Hotel Sample Riverside', price: '€1540', booking_reference: '4123.556.789', provider: 'Booking.com' });
    expect(h.details).toMatchObject({ payment: { total: 1540, status: 'unpaid' } });
  });

  it('items that need review are stored, not saved, and can then be saved', async () => {
    const { res, analyzed } = await importText(F.EXPEDIA_PACKAGE);
    expect(res.items.every(i => i.result === 'needs_review')).toBe(true);
    expect(await q(`select id from public.hotels where trip_id = $1`, [rome.id])).toHaveLength(0);

    const hotel = analyzed[2];
    const payload = bookingFor(hotel.category, hotel.fields, { priceIncludedWith: hotel.priceIncludedWith });
    const result = await asUser(db, U, () => rpc<string>(db, 'smart_import_save_item', [
      res.items[2].item_id, rome.id, payload.table, payload.booking, hotel.fingerprint, payload.hasExpense, payload.docCategory, payload.docName, false,
    ]));
    expect(result).toBe('saved');
    const [h] = await q<Record<string, unknown>>(`select hotel_name, price from public.hotels where trip_id = $1`, [rome.id]);
    expect(h).toMatchObject({ hotel_name: 'Albergo Prova', price: null }); // package price lives on the flight
  });

  it('insurance → Documents module only, no expense', async () => {
    const { res } = await importText(F.HEBREW_INSURANCE);
    expect(res.items[0].result).toBe('saved');
    const docs = await q<{ name: string; category: string }>(`select name, category from public.trip_documents where trip_id = $1 and category = 'insurance'`, [london.id]);
    expect(docs).toHaveLength(1);
    expect(docs[0].name).toContain('5501234567');
  });

  it('undo removes exactly what the import created', async () => {
    const before = await q(`select id from public.restaurants where trip_id = $1`, [rome.id]);
    const { res } = await importText(F.OPENTABLE);
    expect(res.items[0].result).toBe('saved');
    expect(await q(`select id from public.restaurants where trip_id = $1`, [rome.id])).toHaveLength(before.length + 1);
    const r = await asUser(db, U, () => rpc<{ status: string }>(db, 'smart_import_revert', [res.import_id, false]));
    expect(r.status).toBe('reverted');
    expect(await q(`select id from public.restaurants where trip_id = $1`, [rome.id])).toHaveLength(before.length);
  });
});
