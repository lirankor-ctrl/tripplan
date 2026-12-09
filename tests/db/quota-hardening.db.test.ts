// 2026_12_10 quota hardening, on the real migration SQL: usage counts the
// bytes really stored, pending reservations are charged at the per-file
// maximum, quota decisions are serialised, and originals cannot be deleted
// straight through Storage while their import_sources row still exists.

import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, bootDatabase, createUser, rpc } from './harness';

const C = '88888888-8888-4888-8888-888888888888';
const D = '99999999-9999-4999-8999-999999999999';
const E = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let db: PGlite;

type Reserve = { source_id: string; storage_path: string; upload_status: string };
const sha = (c: string) => c.repeat(64);
const pdf = (s: string, size: number) => ({ kind: 'pdf', mime_type: 'application/pdf', byte_size: size, sha256: s, description: 'x.pdf' });
const reserve = (user: string, s: string, size: number) =>
  asUser(db, user, () => rpc<Reserve>(db, 'smart_import_reserve_file', [pdf(s, size)]));
const upload = (user: string, name: string, size: number) =>
  asUser(db, user, () => db.query(`insert into storage.objects (bucket_id, name, owner, metadata) values ('smart-import-sources', $1, $2, $3)`,
    [name, user, JSON.stringify({ size, mimetype: 'application/pdf' })]));
const finish = (user: string, id: string) => asUser(db, user, () => rpc<string>(db, 'smart_import_finish_upload', [id, true]));
const settings = (sql: string) => db.query(`update public.smart_import_settings set ${sql}`);
const usage = async (user: string | null) => (await db.query<{ u: string }>('select public._si_usage($1) as u', [user])).rows[0].u;
const fails = async (p: Promise<unknown>, code: string) => { await expect(p).rejects.toThrow(code); };

beforeAll(async () => {
  db = await bootDatabase();
  for (const u of [C, D, E]) await createUser(db, u);
});

describe('quota uses real stored bytes', () => {
  it('an upload larger than its reservation counts at its real size', async () => {
    await settings('max_bytes_per_user = 20000, max_file_bytes = 15000');
    const r = await reserve(C, sha('1'), 100);
    await upload(C, r.storage_path, 15000);                       // the upload policy allows it…
    expect(await finish(C, r.source_id)).toBe('failed');          // …verification flags it…
    expect(Number(await usage(C))).toBe(15000);                   // …and usage sees the real bytes.
    await fails(reserve(C, sha('2'), 6000), 'user_quota_exceeded'); // old code: 100 + 6000 passed
  });

  it('a reservation still waiting for its upload is charged at the per-file maximum', async () => {
    await settings('max_bytes_per_user = 20000, max_file_bytes = 12000');
    await reserve(D, sha('3'), 100);                               // pending, nothing uploaded yet
    expect(Number(await usage(D))).toBe(12000);
    await fails(reserve(D, sha('4'), 9000), 'user_quota_exceeded'); // 12000 + 9000 > 20000
  });

  it('the normal flow is unchanged: an exact upload counts once, at its size', async () => {
    await settings('max_bytes_per_user = 52428800, max_file_bytes = 10485760');
    const r = await reserve(E, sha('5'), 4321);
    await upload(E, r.storage_path, 4321);
    expect(await finish(E, r.source_id)).toBe('uploaded');
    expect(Number(await usage(E))).toBe(4321);
    const req = '11111111-2222-4333-8444-555555555555';
    await asUser(db, E, () => rpc(db, 'smart_import_commit', [{ client_request_id: req, sources: [{ kind: 'pdf', sha256: sha('5'), raw_text: 'héllo' }], items: [] }]));
    expect(Number(await usage(E))).toBe(4321 + 6);                 // + the extracted text's bytes
  });

  it('app-wide usage is the sum over users', async () => {
    expect(Number(await usage(null))).toBe(Number(await usage(C)) + Number(await usage(D)) + Number(await usage(E)));
  });

  it('every quota-checking RPC serialises on one advisory lock', async () => {
    for (const fn of ['smart_import_reserve_file', 'smart_import_commit']) {
      const def = (await db.query<{ d: string }>(`select pg_get_functiondef('public.${fn}(jsonb)'::regprocedure) as d`)).rows[0].d;
      expect(def).toContain("pg_advisory_xact_lock(hashtext('smart_import_quota'))");
      expect(def).toContain('public._si_usage(v_uid)');
      expect(def).not.toContain('sum(byte_size)');
    }
  });

  it('nobody can call the usage helper directly', async () => {
    await fails(asUser(db, null, () => db.query('select public._si_usage(null)')), 'permission denied');
    await fails(asUser(db, C, () => db.query('select public._si_usage($1)', [C])), 'permission denied');
  });
});

describe('direct Storage deletion', () => {
  it('cannot remove an original while its source row exists; can once the app deleted the row', async () => {
    const path = `${E}/${sha('5')}.pdf`;
    const direct = () => asUser(db, E, () => db.query(`delete from storage.objects where bucket_id = 'smart-import-sources' and name = $1 returning id`, [path]));
    expect((await direct()).rows).toHaveLength(0);                  // still linked to import history
    const src = (await db.query<{ id: string }>('select id from public.import_sources where storage_path = $1', [path])).rows[0].id;
    expect(await asUser(db, E, () => rpc(db, 'smart_import_delete_source', [src]))).toMatchObject({ status: 'in_use' });
    // Revert the import so nothing needs the file, then delete through the app path.
    const imp = (await db.query<{ id: string }>('select id from public.smart_imports where user_id = $1', [E])).rows[0].id;
    await asUser(db, E, () => rpc(db, 'smart_import_revert', [imp, false]));
    expect(await asUser(db, E, () => rpc(db, 'smart_import_delete_source', [src]))).toMatchObject({ status: 'deleted', storage_path: path });
    expect((await direct()).rows).toHaveLength(1);                  // now the client may remove the object
  });

  it("still cannot touch another user's folder", async () => {
    const r = await reserve(C, sha('6'), 100);
    await upload(C, r.storage_path, 100);
    await db.query('delete from public.import_sources where id = $1', [r.source_id]); // orphan object
    const res = await asUser(db, D, () => db.query(`delete from storage.objects where name = $1 returning id`, [r.storage_path]));
    expect(res.rows).toHaveLength(0);
  });
});
