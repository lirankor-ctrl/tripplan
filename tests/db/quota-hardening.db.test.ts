// 2026_12_10 quota hardening, on the real migration SQL (PGlite).
//
// Supabase Storage checks the INSERT policy when an upload STARTS (size not
// known yet) and writes the object row itself when it ENDS, so the tests
// model an upload as: policy check as the user → later "landing" written
// by the server (superuser), possibly after the reservation changed.
// Real parallel transactions are covered by tests/db-concurrency (needs a
// real Postgres); PGlite has a single connection.

import { beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, bootDatabase, createUser, rpc } from './harness';

const U1 = '88888888-8888-4888-8888-888888888888';
const U2 = '99999999-9999-4999-8999-999999999999';
const CAP = 10_000; // bucket file_size_limit in these tests
let db: PGlite;

type Reserve = { source_id: string; storage_path: string; upload_status: string; existing: boolean; cleanup: string[] };
const sha = (n: number) => n.toString(16).padStart(64, '0');
const pdf = (s: string, size: number) => ({ kind: 'pdf', mime_type: 'application/pdf', byte_size: size, sha256: s, description: 'x.pdf' });
const reserve = (u: string, s: string, size: number) => asUser(db, u, () => rpc<Reserve>(db, 'smart_import_reserve_file', [pdf(s, size)]));
const finish = (u: string, id: string, ok = true) => asUser(db, u, () => rpc<string>(db, 'smart_import_finish_upload', [id, ok]));
const deleteSource = (u: string, id: string) => asUser(db, u, () => rpc<{ status: string; storage_path?: string }>(db, 'smart_import_delete_source', [id]));
const objectExists = async (name: string) => (await db.query(`select 1 from storage.objects where bucket_id = 'smart-import-sources' and name = $1`, [name])).rows.length > 0;
// Upload start: the INSERT policy as the user (rolled back — the server writes the row later).
async function uploadAllowed(u: string, name: string): Promise<boolean> {
  await db.exec('begin');
  try {
    await asUser(db, u, () => db.query(`insert into storage.objects (bucket_id, name, owner) values ('smart-import-sources', $1, $2)`, [name, u]));
    return true;
  } catch { return false; } finally { await db.exec('rollback'); }
}
// Upload end: the Storage server writes the object (no RLS), with its real size.
const land = (u: string, name: string, size: number) =>
  db.query(`insert into storage.objects (bucket_id, name, owner, metadata) values ('smart-import-sources', $1, $2, $3)`,
    [name, u, JSON.stringify({ size, mimetype: 'application/pdf' })]);
// remove() through the Storage API: a DELETE under RLS; rows it cannot see are skipped.
const removeViaApi = (u: string, name: string) =>
  asUser(db, u, async () => (await db.query(`delete from storage.objects where bucket_id = 'smart-import-sources' and name = $1 returning name`, [name])).rows.length);
const usage = async (u: string | null) => Number((await db.query<{ v: string }>('select public._si_usage($1) as v', [u])).rows[0].v);
const realBytes = async (u: string | null) => Number((await db.query<{ v: string }>(
  `select coalesce((select sum((metadata->>'size')::bigint) from storage.objects where bucket_id = 'smart-import-sources'
                     and ($1::uuid is null or (storage.foldername(name))[1] = $1::text)), 0)
        + coalesce((select sum(octet_length(raw_text)) from public.import_sources where $1::uuid is null or user_id = $1), 0) as v`, [u])).rows[0].v);
const settings = (sql: string) => db.query(`update public.smart_import_settings set ${sql}`);
const ageAll = async (days: number) => {
  await db.exec('set session_replication_role = replica'); // bypass the updated_at touch trigger
  await db.exec(`update public.import_sources set created_at = now() - interval '${days} days', updated_at = now() - interval '${days} days'`);
  await db.exec('set session_replication_role = default');
};
const fails = async (p: Promise<unknown>, code: string) => { await expect(p).rejects.toThrow(code); };
// Reserve + upload exactly + verify.
async function store(u: string, s: string, size: number) {
  const r = await reserve(u, s, size);
  await land(u, r.storage_path, size);
  expect(await finish(u, r.source_id)).toBe('uploaded');
  return r;
}

beforeEach(async () => {
  db = await bootDatabase();
  for (const u of [U1, U2]) await createUser(db, u);
  await db.query(`update storage.buckets set file_size_limit = $1 where id = 'smart-import-sources'`, [CAP]);
  await settings(`max_file_bytes = ${CAP}, max_bytes_per_user = 25000, max_total_bytes = 1000000, max_imports_per_day = 1000`);
});

describe('admission is charged at the largest possible upload', () => {
  it('per user: a small declared file is refused when less than one full upload remains', async () => {
    await store(U1, sha(1), 10_000);
    await store(U1, sha(2), 8_000);                               // 18 000 used, 7 000 left < CAP
    await fails(reserve(U1, sha(3), 100), 'user_quota_exceeded'); // old rule: 18 000 + 100 passed…
    // …and the policy would then have accepted a full CAP upload: 28 000 > 25 000.
  });

  it('per user: admitted while a full upload still fits, and the worst case stays within quota', async () => {
    await store(U1, sha(1), 10_000);                              // 15 000 left ≥ CAP
    const r = await reserve(U1, sha(2), 100);
    expect(await uploadAllowed(U1, r.storage_path)).toBe(true);
    await land(U1, r.storage_path, CAP);                          // declared 100, sent the maximum
    expect(await finish(U1, r.source_id)).toBe('failed');
    expect(await realBytes(U1)).toBe(20_000);
    expect(await usage(U1)).toBeLessThanOrEqual(25_000);
  });

  it('application-wide: same rule across users', async () => {
    await settings('max_bytes_per_user = 1000000, max_total_bytes = 25000');
    await store(U1, sha(1), 10_000);
    await store(U2, sha(2), 8_000);
    await fails(reserve(U2, sha(3), 100), 'app_quota_exceeded');
    await fails(reserve(U1, sha(4), 100), 'app_quota_exceeded');
  });

  it('without a bucket limit, a pending upload is charged at the whole per-user quota', async () => {
    await db.query(`update storage.buckets set file_size_limit = null where id = 'smart-import-sources'`);
    await reserve(U1, sha(1), 100);
    expect(await usage(U1)).toBe(25_000);
    await fails(reserve(U1, sha(2), 100), 'user_quota_exceeded');
  });
});

describe('failed uploads and retries', () => {
  it('a failed upload keeps its charge (it may still land), so a retry adds nothing', async () => {
    await store(U1, sha(1), 10_000);
    const r = await reserve(U1, sha(2), 5_000);
    expect(await usage(U1)).toBe(20_000);
    expect(await finish(U1, r.source_id, false)).toBe('failed');
    expect(await usage(U1)).toBe(20_000);                         // not released
    await fails(reserve(U1, sha(3), 100), 'user_quota_exceeded'); // 20 000 + CAP > 25 000
    const retry = await reserve(U1, sha(2), 5_000);               // same file again
    expect(retry).toMatchObject({ existing: true, upload_status: 'pending' });
    expect(await usage(U1)).toBe(20_000);
  });

  it('per user: a retry is refused while usage is already over the quota, and the row stays failed', async () => {
    await store(U1, sha(1), 10_000);
    const r = await reserve(U1, sha(2), 5_000);
    await finish(U1, r.source_id, false);
    await settings('max_bytes_per_user = 15000');                 // quota lowered below usage (20 000)
    await fails(reserve(U1, sha(2), 5_000), 'user_quota_exceeded');
    expect((await db.query<{ s: string }>('select upload_status as s from public.import_sources where id = $1', [r.source_id])).rows[0].s).toBe('failed');
    expect(await uploadAllowed(U1, r.storage_path)).toBe(false);  // no pending path to upload into
  });

  it('application-wide: a retry is refused while total usage is over the app quota', async () => {
    await settings('max_bytes_per_user = 1000000, max_total_bytes = 1000000');
    await store(U2, sha(9), 10_000);
    const r = await reserve(U1, sha(2), 5_000);
    await finish(U1, r.source_id, false);
    await settings('max_total_bytes = 15000');                    // total usage 20 000
    await fails(reserve(U1, sha(2), 5_000), 'app_quota_exceeded');
  });

  it('a late upload landing after "failed" never raises usage', async () => {
    const r = await reserve(U1, sha(2), 100);
    expect(await uploadAllowed(U1, r.storage_path)).toBe(true);   // upload starts while pending
    await finish(U1, r.source_id, false);                         // client gave up (timeout)
    const before = await usage(U1);
    await land(U1, r.storage_path, CAP);                          // …but the server finished it
    expect(await usage(U1)).toBeLessThanOrEqual(before);
  });

  it('an unfinished upload cannot be deleted early to free its charge; after two idle days it can', async () => {
    const r = await reserve(U1, sha(2), 100);
    await finish(U1, r.source_id, false);
    expect(await deleteSource(U1, r.source_id)).toMatchObject({ status: 'in_use' });
    expect(await usage(U1)).toBe(CAP);
    await ageAll(3);
    expect(await deleteSource(U1, r.source_id)).toMatchObject({ status: 'deleted' });
    expect(await usage(U1)).toBe(0);
  });

  it('cleanup waits for two idle days, counted from the last change (a retry restarts it)', async () => {
    const r = await reserve(U1, sha(2), 100);
    await finish(U1, r.source_id, false);
    await ageAll(3);
    await reserve(U1, sha(2), 100);                               // retry touches the row
    expect((await reserve(U1, sha(3), 100)).cleanup).toEqual([]); // not cleaned up
    await ageAll(3);
    expect((await reserve(U1, sha(4), 100)).cleanup).toEqual(expect.arrayContaining([r.storage_path]));
  });
});

describe('deletion protection (Storage API remove() = DELETE under RLS)', () => {
  it('an original whose row exists is silently skipped; the app path (row first, then object) works', async () => {
    const r = await store(U1, sha(1), 1_000);
    expect(await removeViaApi(U1, r.storage_path)).toBe(0);
    expect(await objectExists(r.storage_path)).toBe(true);
    expect(await deleteSource(U1, r.source_id)).toMatchObject({ status: 'deleted', storage_path: r.storage_path });
    expect(await removeViaApi(U1, r.storage_path)).toBe(1);
  });

  it('cleanup paths returned by a reservation can be removed by the client', async () => {
    const r = await reserve(U1, sha(1), 1_000);
    await land(U1, r.storage_path, 1_000);                        // uploaded, never confirmed or imported
    await ageAll(3);
    const next = await reserve(U1, sha(2), 1_000);
    expect(next.cleanup).toEqual([r.storage_path]);
    expect(await removeViaApi(U1, r.storage_path)).toBe(1);
  });

  it("another user's object is invisible: not even an orphan can be removed", async () => {
    const r = await store(U1, sha(1), 1_000);
    await db.query('delete from public.import_sources where id = $1', [r.source_id]); // orphan
    expect(await removeViaApi(U2, r.storage_path)).toBe(0);
    expect(await objectExists(r.storage_path)).toBe(true);
  });

  it('an orphan object (row gone, file left behind) still counts until it is removed', async () => {
    const r = await store(U1, sha(1), 4_000);
    expect(await deleteSource(U1, r.source_id)).toMatchObject({ status: 'deleted' }); // client never removed it
    expect(await usage(U1)).toBe(4_000);
  });
});

describe('helpers are not callable from the API', () => {
  it('anon and authenticated cannot run _si_usage / _si_upload_cap', async () => {
    for (const u of [null, U1]) {
      await fails(asUser(db, u, () => db.query('select public._si_usage(null)')), 'permission denied');
      await fails(asUser(db, u, () => db.query('select public._si_upload_cap()')), 'permission denied');
    }
  });
});

// Interleavings of reservations, upload starts, late landings, verifications,
// deletions, direct removals, text commits and time passing, for two users.
// After every step: nothing linked was removed, and the bytes that are or
// could still become stored never exceed either quota.
describe('model: random interleavings never exceed the quotas', () => {
  function rng(seed: number) {
    return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  for (const seed of [1, 2, 3, 4, 5]) {
    it(`seed ${seed}`, async () => {
      const PER_USER = 35_000, TOTAL = 50_000;
      await settings(`max_bytes_per_user = ${PER_USER}, max_total_bytes = ${TOTAL}`);
      const rand = rng(seed);
      const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
      const inFlight: Array<{ u: string; path: string; size: number }> = [];
      const ok = async (p: Promise<unknown>) => { try { await p; } catch (e) { if (!/quota_exceeded/.test(String(e))) throw e; } };
      const rows = async (u: string) => (await db.query<{ id: string; storage_path: string; upload_status: string }>(
        'select id, storage_path, upload_status from public.import_sources where user_id = $1 and storage_path is not null', [u])).rows;
      for (let step = 0; step < 120; step++) {
        const u = pick([U1, U2]);
        const op = pick(['reserve', 'reserve', 'start', 'land', 'land', 'finish', 'delete', 'remove', 'commit', 'age']);
        const mine = await rows(u);
        const row = mine.length ? pick(mine) : null;
        if (op === 'reserve') await ok(reserve(u, sha(Math.floor(rand() * 8) + (u === U1 ? 0 : 100)), 1 + Math.floor(rand() * CAP)));
        if (op === 'start' && row && row.upload_status === 'pending' && !(await objectExists(row.storage_path))) {
          if (await uploadAllowed(u, row.storage_path)) inFlight.push({ u, path: row.storage_path, size: 1 + Math.floor(rand() * CAP) });
        }
        if (op === 'land' && inFlight.length) {
          const f = inFlight.splice(Math.floor(rand() * inFlight.length), 1)[0];
          if (!(await objectExists(f.path))) await land(f.u, f.path, f.size);
        }
        if (op === 'finish' && row && row.upload_status !== 'uploaded') await finish(u, row.id, rand() < 0.7);
        if (op === 'delete' && row) {
          const r = await deleteSource(u, row.id);
          if (r.status === 'deleted' && r.storage_path && rand() < 0.7) await removeViaApi(u, r.storage_path);
        }
        if (op === 'remove') {
          const objs = (await db.query<{ name: string }>(`select name from storage.objects where (storage.foldername(name))[1] = $1`, [u])).rows;
          if (objs.length) {
            const name = pick(objs).name;
            const linked = (await db.query('select 1 from public.import_sources where storage_path = $1', [name])).rows.length > 0;
            const removed = await removeViaApi(u, name);
            expect(linked && removed > 0, `step ${step}: removed a linked original`).toBe(false);
          }
        }
        if (op === 'commit' && row) {
          await ok(asUser(db, u, () => rpc(db, 'smart_import_commit', [{
            client_request_id: crypto.randomUUID(), items: [],
            sources: [{ kind: 'pdf', sha256: row.storage_path.split('/')[1].split('.')[0], raw_text: 'x'.repeat(Math.floor(rand() * 4000)) }],
          }])));
        }
        if (op === 'age') { await ageAll(3); inFlight.length = 0; } // no upload stays open that long
        for (const who of [U1, U2]) {
          expect(await usage(who), `step ${step} ${op}: user usage`).toBeLessThanOrEqual(PER_USER);
          expect(await realBytes(who)).toBeLessThanOrEqual(await usage(who));
        }
        expect(await usage(null), `step ${step} ${op}: app usage`).toBeLessThanOrEqual(TOTAL);
        // Any upload still in flight can land without breaking either quota.
        expect(await usage(null)).toBeGreaterThanOrEqual(await realBytes(null));
      }
    }, 60_000);
  }
});
