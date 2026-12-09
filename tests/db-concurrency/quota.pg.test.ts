// Real parallel transactions against a real Postgres (PGlite has a single
// connection). Each request runs like a PostgREST call: its own connection
// and transaction, role authenticated, jwt sub = the user.
//
// Opt-in, on a THROWAWAY database (everything in it is dropped):
//   PG_TEST_URL=postgres://user:pass@localhost:5432/throwaway npx vitest run tests/db-concurrency

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { SUPABASE_GRANTS, SUPABASE_STUBS, databaseScripts } from '../db/harness';

const URL = process.env.PG_TEST_URL;
const U1 = '88888888-8888-4888-8888-888888888888';
const U2 = '99999999-9999-4999-8999-999999999999';
const CAP = 10_000;
const sha = (n: number) => n.toString(16).padStart(64, '0');

describe.skipIf(!URL)('quota under real concurrency', () => {
  const pool = new pg.Pool({ connectionString: URL, max: 40 });
  afterAll(() => pool.end());

  async function reset() {
    await pool.query(`drop schema if exists public cascade; drop schema if exists auth cascade; drop schema if exists storage cascade;
      create schema public; grant all on schema public to public;
      do $$ begin
        if exists (select 1 from pg_roles where rolname = 'anon') then execute 'drop owned by anon'; drop role anon; end if;
        if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'drop owned by authenticated'; drop role authenticated; end if;
      end $$;`);
    await pool.query(SUPABASE_STUBS);
    const { schema, migrations } = databaseScripts();
    await pool.query(schema);
    for (const m of migrations) { await pool.query(SUPABASE_GRANTS); await pool.query(m.sql); }
    await pool.query(SUPABASE_GRANTS);
    for (const u of [U1, U2]) await pool.query('insert into auth.users (id) values ($1)', [u]);
    await pool.query(`update storage.buckets set file_size_limit = ${CAP} where id = 'smart-import-sources'`);
    await pool.query(`update public.smart_import_settings set max_file_bytes = ${CAP}, max_bytes_per_user = 35000,
      max_total_bytes = 1000000, max_imports_per_day = 1000`);
  }

  // One API request: own connection, own transaction, as the user.
  async function asRequest<T>(user: string, sql: string, params: unknown[]): Promise<T> {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('set local role authenticated');
      await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user]);
      const r = await c.query(sql, params);
      await c.query('commit');
      return r.rows[0]?.r as T;
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally { c.release(); }
  }
  const reserve = (u: string, s: string, size: number) =>
    asRequest<{ source_id: string; storage_path: string; existing: boolean }>(u, 'select public.smart_import_reserve_file($1) as r',
      [{ kind: 'pdf', mime_type: 'application/pdf', byte_size: size, sha256: s, description: 'x.pdf' }]);
  const usage = async (u: string | null) => Number((await pool.query('select public._si_usage($1) as v', [u])).rows[0].v);
  const settle = async <T,>(ps: Promise<T>[]) => {
    const r = await Promise.allSettled(ps);
    const errors = r.filter(x => x.status === 'rejected').map(x => String((x as PromiseRejectedResult).reason));
    return { ok: r.filter(x => x.status === 'fulfilled').length, errors };
  };

  beforeEach(reset, 120_000);

  it('per user: a burst of 20 parallel reservations admits exactly what fits (3 × 10 000 ≤ 35 000)', async () => {
    const { ok, errors } = await settle(Array.from({ length: 20 }, (_, i) => reserve(U1, sha(i + 1), 100)));
    expect(ok).toBe(3);
    expect(errors.every(e => e.includes('user_quota_exceeded'))).toBe(true);
    expect(await usage(U1)).toBeLessThanOrEqual(35_000);
  });

  it('application-wide: two users bursting in parallel cannot pass the app quota together', async () => {
    await pool.query('update public.smart_import_settings set max_bytes_per_user = 1000000, max_total_bytes = 45000');
    const { ok, errors } = await settle([
      ...Array.from({ length: 10 }, (_, i) => reserve(U1, sha(i + 1), 100)),
      ...Array.from({ length: 10 }, (_, i) => reserve(U2, sha(i + 100), 100)),
    ]);
    expect(ok).toBe(4);
    expect(errors.every(e => e.includes('app_quota_exceeded'))).toBe(true);
    expect(await usage(null)).toBeLessThanOrEqual(45_000);
  });

  it('the same file reserved in parallel yields one row; every caller gets it', async () => {
    const { ok, errors } = await settle(Array.from({ length: 10 }, () => reserve(U1, sha(7), 100)));
    expect(errors).toEqual([]);
    expect(ok).toBe(10);
    expect(Number((await pool.query('select count(*) as n from public.import_sources where sha256 = $1', [sha(7)])).rows[0].n)).toBe(1);
  });

  it('parallel reservations, uploads landing, failures, text commits and deletions keep both quotas', async () => {
    await pool.query('update public.smart_import_settings set max_bytes_per_user = 35000, max_total_bytes = 50000');
    const first = await reserve(U1, sha(1), 100);
    const failed = await reserve(U2, sha(200), 100);
    const work: Promise<unknown>[] = [];
    for (let i = 0; i < 12; i++) {
      work.push(reserve(i % 2 ? U1 : U2, sha(300 + i), 1 + i * 700));
      // The Storage server writing objects (its own connection, no RLS).
      if (i === 3) work.push(pool.query(`insert into storage.objects (bucket_id, name, owner, metadata) values ('smart-import-sources', $1, $2, $3)`,
        [first.storage_path, U1, JSON.stringify({ size: CAP, mimetype: 'application/pdf' })]));
      if (i === 5) work.push(asRequest(U2, 'select public.smart_import_finish_upload($1, false) as r', [failed.source_id]));
      if (i === 7) work.push(asRequest(U1, 'select public.smart_import_commit($1) as r', [{ client_request_id: crypto.randomUUID(), items: [],
        sources: [{ kind: 'pdf', sha256: sha(1), raw_text: 'x'.repeat(3000) }] }]));
      if (i === 9) work.push(asRequest(U2, 'select public.smart_import_delete_source($1) as r', [failed.source_id]));
    }
    const { errors } = await settle(work);
    expect(errors.every(e => /quota_exceeded/.test(e))).toBe(true);
    expect(await usage(U1)).toBeLessThanOrEqual(35_000);
    expect(await usage(U2)).toBeLessThanOrEqual(35_000);
    expect(await usage(null)).toBeLessThanOrEqual(50_000);
  });
}, 300_000);
