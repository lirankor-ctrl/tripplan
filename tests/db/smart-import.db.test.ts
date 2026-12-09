// Runs the real Smart Import migration in an in-process Postgres (PGlite)
// and exercises its RPCs as two separate signed-in users. Synthetic data only.

import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, bootDatabase, createUser, rpc } from './harness';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const SHA = (c: string) => c.repeat(64).slice(0, 64);

let db: PGlite;
let tripA: string;
let tripB: string;

async function makeTrip(user: string, name: string): Promise<string> {
  return asUser(db, user, async () => {
    const r = await db.query<{ id: string }>(
      `insert into public.trips (user_id, name, destination, start_date, end_date)
       values ($1, $2, 'London', '2027-03-10', '2027-03-17') returning id`, [user, name]);
    return r.rows[0].id;
  });
}

function flightItem(overrides: Record<string, unknown> = {}) {
  return {
    source_ref: 's1', position: 0, category: 'flight', fingerprint: 'flight|LY315|2027-03-10',
    trip_id: tripA, auto_save: true, target_table: 'flights', has_expense: true,
    booking: {
      transport_type: 'flight', type: 'international', airline: 'EL AL', flight_number: 'LY315',
      departure_airport: 'TLV', arrival_airport: 'LHR', departure_date: '2027-03-10', departure_time: '08:15',
      arrival_date: '2027-03-10', arrival_time: '11:55', price: '€420', booking_reference: 'ABC123',
      provider: 'EL AL', booking_status: 'confirmed', details: { terminal: '3' },
    },
    extracted: {}, issues: [], doc_category: 'flight_ticket', doc_name: 'EL AL ABC123',
    ...overrides,
  };
}

function commitPayload(requestId: string, items: unknown[], text = 'synthetic confirmation text') {
  return {
    client_request_id: requestId,
    preferred_trip_id: tripA,
    sources: [{ ref: 's1', kind: 'text', description: 'email', sha256: SHA(requestId.slice(0, 1)), raw_text: text }],
    items,
  };
}

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const r = await db.query<{ n: number }>(sql, params);
  return Number(r.rows[0].n);
}

beforeAll(async () => {
  db = await bootDatabase();
  await createUser(db, A);
  await createUser(db, B);
  tripA = await makeTrip(A, 'Trip A');
  tripB = await makeTrip(B, 'Trip B');
});

describe('smart_import_commit', () => {
  it('saves an auto-save booking, a review item, one document and one source atomically', async () => {
    const res = await asUser(db, A, () => rpc<{ import_id: string; items: { result: string }[] }>(db, 'smart_import_commit', [
      commitPayload('a0000000-0000-4000-8000-000000000001', [
        flightItem(),
        { source_ref: 's1', position: 1, category: 'hotel', trip_id: tripA, auto_save: false,
          target_table: 'hotels', extracted: { fields: { hotelName: 'Synthetic Inn' } }, issues: [{ field: 'checkIn', code: 'missing' }] },
      ]),
    ]));
    expect(res.items.map(i => i.result)).toEqual(['saved', 'needs_review']);
    expect(await count(`select count(*) n from flights where user_id = $1 and flight_number = 'LY315'`, [A])).toBe(1);
    expect(await count(`select count(*) n from trip_documents where trip_id = $1 and import_source_id is not null`, [tripA])).toBe(1);
    const imp = await db.query<{ status: string; saved_count: number; expense_count: number; review_count: number }>(
      'select status, saved_count, expense_count, review_count from smart_imports where id = $1', [res.import_id]);
    expect(imp.rows[0]).toMatchObject({ status: 'partial', saved_count: 1, expense_count: 1, review_count: 1 });
  });

  it('is idempotent for a retried request id', async () => {
    const res = await asUser(db, A, () => rpc<{ replayed: boolean }>(db, 'smart_import_commit', [
      commitPayload('a0000000-0000-4000-8000-000000000001', [flightItem()]),
    ]));
    expect(res.replayed).toBe(true);
    expect(await count(`select count(*) n from flights where flight_number = 'LY315'`)).toBe(1);
  });

  it('marks a re-import of the same booking (new request, same fingerprint) as duplicate', async () => {
    const res = await asUser(db, A, () => rpc<{ items: { result: string }[] }>(db, 'smart_import_commit', [
      commitPayload('b0000000-0000-4000-8000-000000000002', [flightItem()], 'same booking as a PDF'),
    ]));
    expect(res.items[0].result).toBe('duplicate');
    expect(await count(`select count(*) n from flights where flight_number = 'LY315'`)).toBe(1);
  });

  it('stores an identical source only once', async () => {
    await asUser(db, A, () => rpc(db, 'smart_import_commit', [
      commitPayload('a0000000-0000-4000-8000-000000000003', []),
    ]));
    expect(await count(`select count(*) n from import_sources where user_id = $1 and sha256 = $2`, [A, SHA('a')])).toBe(1);
  });

  it('rolls back everything when any item is invalid', async () => {
    const before = await count('select count(*) n from smart_imports');
    await expect(asUser(db, A, () => rpc(db, 'smart_import_commit', [
      commitPayload('c0000000-0000-4000-8000-000000000004', [
        flightItem({ fingerprint: 'flight|LY001|2027-03-11', booking: { ...flightItem().booking, flight_number: 'LY001' } }),
        flightItem({ position: 1, fingerprint: 'x', booking: { departure_date: '11/03/2027' } }),
      ]),
    ]))).rejects.toThrow(/invalid_date/);
    expect(await count('select count(*) n from smart_imports')).toBe(before);
    expect(await count(`select count(*) n from flights where flight_number = 'LY001'`)).toBe(0);
  });

  it('rejects anonymous callers', async () => {
    await expect(asUser(db, null, () => rpc(db, 'smart_import_commit', [commitPayload('d0000000-0000-4000-8000-000000000005', [])])))
      .rejects.toThrow(/permission denied/);
  });
});

describe('cross-user isolation', () => {
  it('cannot read another user\'s imports, items, or sources', async () => {
    await asUser(db, B, async () => {
      expect(await count('select count(*) n from smart_imports')).toBe(0);
      expect(await count('select count(*) n from import_items')).toBe(0);
      expect(await count('select count(*) n from import_sources')).toBe(0);
    });
  });

  it('cannot import into another user\'s trip', async () => {
    await expect(asUser(db, B, () => rpc(db, 'smart_import_commit', [{
      ...commitPayload('e0000000-0000-4000-8000-000000000006', [flightItem({ trip_id: tripA })]),
      preferred_trip_id: null,
    }]))).rejects.toThrow(/trip_not_found/);
  });

  it('cannot save, revert, or skip another user\'s items', async () => {
    const item = (await db.query<{ id: string; import_id: string }>(
      `select id, import_id from import_items where user_id = $1 and status = 'needs_review' limit 1`, [A])).rows[0];
    await asUser(db, B, async () => {
      await expect(rpc(db, 'smart_import_save_item', [item.id, tripB, 'hotels', {}, null, false, null, null, false]))
        .rejects.toThrow(/item_not_found/);
      await expect(rpc(db, 'smart_import_revert', [item.import_id, true])).rejects.toThrow(/import_not_found/);
      await expect(rpc(db, 'smart_import_skip_item', [item.id])).rejects.toThrow(/item_not_found/);
    });
  });

  it('cannot write import tables directly (no insert policy)', async () => {
    await expect(asUser(db, B, () => db.query(
      `insert into import_items (user_id, import_id, category) values ($1, gen_random_uuid(), 'flight')`, [B])))
      .rejects.toThrow(/row-level security/);
  });
});

describe('review, update and undo', () => {
  it('saves a reviewed item and blocks a same-reference copy unless forced', async () => {
    const item = (await db.query<{ id: string }>(
      `select id from import_items where user_id = $1 and status = 'needs_review' limit 1`, [A])).rows[0];
    const hotel = { hotel_name: 'Synthetic Inn', arrival_date: '2027-03-10', departure_date: '2027-03-14', booking_reference: 'H-77', price: '£600' };
    const r1 = await asUser(db, A, () => rpc<string>(db, 'smart_import_save_item', [item.id, tripA, 'hotels', hotel, 'hotel|ref|H-77', true, 'hotel_booking', 'Inn', false]));
    expect(r1).toBe('saved');

    const res = await asUser(db, A, () => rpc<{ items: { item_id: string; result: string }[] }>(db, 'smart_import_commit', [
      commitPayload('f0000000-0000-4000-8000-000000000007', [{ source_ref: 's1', position: 0, category: 'hotel', trip_id: tripA,
        auto_save: true, target_table: 'hotels', fingerprint: 'hotel|other-key', booking: hotel }], 'second room, same ref'),
    ]));
    expect(res.items[0].result).toBe('needs_review');
    const forced = await asUser(db, A, () => rpc<string>(db, 'smart_import_save_item', [res.items[0].item_id, tripA, 'hotels', hotel, 'hotel|other-key', true, null, null, true]));
    expect(forced).toBe('saved');
    expect(await count(`select count(*) n from hotels where booking_reference = 'H-77'`)).toBe(2);
  });

  it('undo removes only the import\'s records and its document', async () => {
    const unrelated = await asUser(db, A, async () => (await db.query<{ id: string }>(
      `insert into flights (user_id, trip_id, type, airline, departure_date) values ($1, $2, 'international', 'Manual', '2027-03-12') returning id`,
      [A, tripA])).rows[0].id);
    const res = await asUser(db, A, () => rpc<{ import_id: string }>(db, 'smart_import_commit', [
      commitPayload('90000000-0000-4000-8000-000000000008', [
        flightItem({ fingerprint: 'flight|LY002|2027-03-16', booking: { ...flightItem().booking, flight_number: 'LY002', departure_date: '2027-03-16', arrival_date: '2027-03-16' } }),
      ], 'return flight email'),
    ]));
    expect(await count(`select count(*) n from flights where flight_number = 'LY002'`)).toBe(1);
    const docsBefore = await count('select count(*) n from trip_documents where trip_id = $1', [tripA]);

    const out = await asUser(db, A, () => rpc<{ status: string; removed: number }>(db, 'smart_import_revert', [res.import_id, false]));
    expect(out).toMatchObject({ status: 'reverted', removed: 1 });
    expect(await count(`select count(*) n from flights where flight_number = 'LY002'`)).toBe(0);
    expect(await count('select count(*) n from flights where id = $1', [unrelated])).toBe(1);
    expect(await count('select count(*) n from trip_documents where trip_id = $1', [tripA])).toBe(docsBefore - 1);
    // Retry of an undone import is a no-op, never a second deletion.
    const again = await asUser(db, A, () => rpc<{ status: string }>(db, 'smart_import_revert', [res.import_id, false]));
    expect(again.status).toBe('already_reverted');
  });

  it('asks for confirmation before undoing a booking the user edited', async () => {
    const res = await asUser(db, A, () => rpc<{ import_id: string }>(db, 'smart_import_commit', [
      commitPayload('80000000-0000-4000-8000-000000000009', [
        flightItem({ fingerprint: 'flight|LY003|2027-03-13', booking: { ...flightItem().booking, flight_number: 'LY003' } }),
      ], 'edited later'),
    ]));
    // A later, separate edit by the user (new transaction → newer updated_at).
    await asUser(db, A, () => db.query(`update flights set departure_time = '09:00', updated_at = now() + interval '1 minute' where flight_number = 'LY003'`));
    const out = await asUser(db, A, () => rpc<{ status: string }>(db, 'smart_import_revert', [res.import_id, false]));
    expect(out.status).toBe('confirm_required');
    expect(await count(`select count(*) n from flights where flight_number = 'LY003'`)).toBe(1);
    const forced = await asUser(db, A, () => rpc<{ status: string }>(db, 'smart_import_revert', [res.import_id, true]));
    expect(forced.status).toBe('reverted');
    expect(await count(`select count(*) n from flights where flight_number = 'LY003'`)).toBe(0);
  });

  it('approved update / cancellation is restored exactly on undo (legacy values kept verbatim)', async () => {
    const legacyId = await asUser(db, A, async () => (await db.query<{ id: string }>(
      `insert into hotels (user_id, trip_id, hotel_name, arrival_date, departure_date, notes, price)
       values ($1, $2, 'Legacy Hotel', '2027-03-10', '2027-03-12', 'free text 8pm', '300') returning id`, [A, tripA])).rows[0].id);
    const res = await asUser(db, A, () => rpc<{ import_id: string; items: { item_id: string }[] }>(db, 'smart_import_commit', [
      commitPayload('70000000-0000-4000-8000-00000000000a', [
        { source_ref: 's1', position: 0, category: 'hotel', trip_id: tripA, auto_save: false, target_table: 'hotels' },
      ], 'cancellation email'),
    ]));
    const upd = await asUser(db, A, () => rpc<string>(db, 'smart_import_apply_update', [
      res.items[0].item_id, 'hotels', legacyId, { booking_status: 'cancelled', departure_date: '2027-03-13' }, 'cancel']));
    expect(upd).toBe('updated');
    expect((await db.query<{ booking_status: string }>('select booking_status from hotels where id = $1', [legacyId])).rows[0].booking_status).toBe('cancelled');

    await asUser(db, A, () => rpc(db, 'smart_import_revert', [res.import_id, false]));
    const row = (await db.query<Record<string, unknown>>('select * from hotels where id = $1', [legacyId])).rows[0];
    expect(row.booking_status).toBeNull();
    expect(row.notes).toBe('free text 8pm');
    expect(row.price).toBe('300');
    expect(String(row.departure_date)).toContain('2027');
  });
});

describe('limits', () => {
  it('enforces the per-user storage quota and the daily rate limit', async () => {
    await db.exec(`update smart_import_settings set max_bytes_per_user = 10`);
    await expect(asUser(db, B, () => rpc(db, 'smart_import_commit', [{
      client_request_id: '60000000-0000-4000-8000-00000000000b', preferred_trip_id: null,
      sources: [{ ref: 's1', kind: 'text', sha256: SHA('b'), raw_text: 'more than ten bytes of text' }], items: [],
    }]))).rejects.toThrow(/user_quota_exceeded/);
    await db.exec(`update smart_import_settings set max_bytes_per_user = 52428800, max_imports_per_day = 0`);
    await expect(asUser(db, B, () => rpc(db, 'smart_import_commit', [{
      client_request_id: '60000000-0000-4000-8000-00000000000c', sources: [], items: [],
    }]))).rejects.toThrow(/rate_limited/);
    await db.exec(`update smart_import_settings set max_imports_per_day = 50`);
  });

  it('rejects oversized pasted text', async () => {
    await db.exec(`update smart_import_settings set max_text_chars = 5`);
    await expect(asUser(db, B, () => rpc(db, 'smart_import_commit', [{
      client_request_id: '60000000-0000-4000-8000-00000000000d',
      sources: [{ ref: 's1', kind: 'text', sha256: SHA('c'), raw_text: 'too long' }], items: [],
    }]))).rejects.toThrow(/text_too_long/);
    await db.exec(`update smart_import_settings set max_text_chars = 100000`);
  });
});

describe('private storage bucket', () => {
  it('is created private and only accepts uploads into a reserved path of the same user', async () => {
    const bucket = (await db.query<{ public: boolean }>(`select public from storage.buckets where id = 'smart-import-sources'`)).rows[0];
    expect(bucket.public).toBe(false);
    const path = `${A}/src-1/ticket.pdf`;
    await db.query(
      `insert into import_sources (user_id, kind, byte_size, sha256, storage_bucket, storage_path, upload_status)
       values ($1, 'pdf', 100, $2, 'smart-import-sources', $3, 'pending')`, [A, SHA('d'), path]);

    await expect(asUser(db, A, () => db.query(
      `insert into storage.objects (bucket_id, name) values ('smart-import-sources', $1)`, [`${A}/not-reserved.pdf`])))
      .rejects.toThrow(/row-level security/);
    await expect(asUser(db, B, () => db.query(
      `insert into storage.objects (bucket_id, name) values ('smart-import-sources', $1)`, [path])))
      .rejects.toThrow(/row-level security/);
    await asUser(db, A, () => db.query(`insert into storage.objects (bucket_id, name) values ('smart-import-sources', $1)`, [path]));
    expect(await asUser(db, B, () => count(`select count(*) n from storage.objects where bucket_id = 'smart-import-sources'`))).toBe(0);
  });
});
