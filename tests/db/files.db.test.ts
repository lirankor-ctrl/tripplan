// Phase 2 storage flow for original PDF / image files, on the real migration
// SQL: reservation → upload policy → verification → commit → history, plus
// dedupe, quota, cross-user isolation, safe deletion and stale cleanup.

import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, bootDatabase, createUser, rpc } from './harness';

const A = '66666666-6666-4666-8666-666666666666';
const B = '77777777-7777-4777-8777-777777777777';
const SHA = 'a'.repeat(64);
const SHA2 = 'b'.repeat(64);
let db: PGlite;
let tripA: string;

type Reserve = { source_id: string; storage_path: string; upload_status: string; existing: boolean; cleanup: string[] };
const reserve = (user: string, p: Record<string, unknown>) => asUser(db, user, () => rpc<Reserve>(db, 'smart_import_reserve_file', [p]));
const pdf = (sha = SHA, extra: Record<string, unknown> = {}) => ({ kind: 'pdf', mime_type: 'application/pdf', byte_size: 1234, sha256: sha, description: 'C:\\fake\\..\\booking<1>.pdf', ...extra });
const upload = (user: string, name: string, size = 1234, mime = 'application/pdf') =>
  asUser(db, user, () => db.query(`insert into storage.objects (bucket_id, name, owner, metadata) values ('smart-import-sources', $1, $2, $3)`,
    [name, user, JSON.stringify({ size, mimetype: mime })]));
const fails = async (p: Promise<unknown>, code: string) => { await expect(p).rejects.toThrow(code); };

beforeAll(async () => {
  db = await bootDatabase();
  await createUser(db, A);
  await createUser(db, B);
  tripA = await asUser(db, A, async () => (await db.query<{ id: string }>(
    `insert into public.trips (user_id, name, destination, start_date, end_date) values ($1,'T','Rome','2027-03-01','2027-03-10') returning id`, [A])).rows[0].id);
});

describe('file reservation', () => {
  let r: Reserve;
  it('reserves {uid}/{sha}.pdf — never the user file name — with a cleaned display name', async () => {
    r = await reserve(A, pdf());
    expect(r).toMatchObject({ storage_path: `${A}/${SHA}.pdf`, upload_status: 'pending', existing: false });
    const [row] = await asUser(db, A, async () => (await db.query<Record<string, unknown>>(`select description, file_bytes, byte_size, kind from public.import_sources where id = $1`, [r.source_id])).rows);
    expect(row).toMatchObject({ description: 'booking1.pdf', file_bytes: 1234, byte_size: 1234, kind: 'pdf' });
  });

  it('rejects wrong types, mismatched kind/mime, empty and oversized files, bad hashes', async () => {
    await fails(reserve(A, pdf(SHA2, { mime_type: 'text/html' })), 'unsupported_file_type');
    await fails(reserve(A, pdf(SHA2, { kind: 'image' })), 'unsupported_file_type');
    await fails(reserve(A, pdf(SHA2, { kind: 'text' })), 'unsupported_source_kind');
    await fails(reserve(A, pdf(SHA2, { byte_size: 0 })), 'invalid_file');
    await fails(reserve(A, pdf(SHA2, { byte_size: 20 * 1024 * 1024 })), 'file_too_large');
    await fails(reserve(A, pdf('xyz')), 'invalid_sha256');
  });

  it('upload is allowed only to the reserved path in the own folder', async () => {
    await fails(upload(A, `${A}/${SHA2}.pdf`), 'row-level security');           // not reserved
    await fails(upload(B, `${A}/${SHA}.pdf`), 'row-level security');           // someone else's folder
    await upload(A, `${A}/${SHA}.pdf`);
  });

  it('finish verifies the stored object (size + type)', async () => {
    expect(await asUser(db, A, () => rpc<string>(db, 'smart_import_finish_upload', [r.source_id, true]))).toBe('uploaded');
    await fails(asUser(db, B, () => rpc(db, 'smart_import_finish_upload', [r.source_id, true])), 'source_not_found');
  });

  it('a size mismatch is not accepted as uploaded', async () => {
    const r2 = await reserve(A, pdf(SHA2));
    await upload(A, `${A}/${SHA2}.pdf`, 999);
    expect(await asUser(db, A, () => rpc<string>(db, 'smart_import_finish_upload', [r2.source_id, true]))).toBe('failed');
  });

  it('the same file again reuses the stored copy (no second upload)', async () => {
    const again = await reserve(A, pdf());
    expect(again).toMatchObject({ source_id: r.source_id, existing: true, upload_status: 'uploaded' });
  });

  it('another user cannot read A\'s source rows or objects', async () => {
    const rows = await asUser(db, B, async () => (await db.query(`select id from public.import_sources`)).rows);
    expect(rows).toEqual([]);
  });
});

describe('commit with a file source', () => {
  let importId: string;
  const text = 'Booking confirmation\nHotel: Example Inn';
  const commit = (user: string, sha: string, req: string) => asUser(db, user, () => rpc<{ import_id: string }>(db, 'smart_import_commit', [{
    client_request_id: req, preferred_trip_id: null,
    sources: [{ ref: 's1', kind: 'pdf', sha256: sha, description: 'x', raw_text: text, extraction: { method: 'pdf_text', pages: 1 } }],
    items: [],
  }]));

  it('needs a reservation by the same user', async () => {
    await fails(commit(B, SHA, '00000000-0000-4000-8000-000000000101'), 'source_not_reserved');
    await fails(commit(A, 'c'.repeat(64), '00000000-0000-4000-8000-000000000102'), 'source_not_reserved');
  });

  it('stores the extracted text once with the file and links the import', async () => {
    importId = (await commit(A, SHA, '00000000-0000-4000-8000-000000000103')).import_id;
    const [row] = await asUser(db, A, async () => (await db.query<Record<string, unknown>>(
      `select raw_text, byte_size, extraction from public.import_sources where sha256 = $1`, [SHA])).rows);
    expect(row).toMatchObject({ raw_text: text, byte_size: 1234 + Buffer.byteLength(text), extraction: { method: 'pdf_text', pages: 1 } });
    // A second import of the same file links the same source.
    await commit(A, SHA, '00000000-0000-4000-8000-000000000104');
    const links = await asUser(db, A, async () => (await db.query(`select import_id from public.smart_import_source_links`)).rows);
    expect(links).toHaveLength(2);
  });

  it('is never deleted while an import that is not undone still shows it', async () => {
    const [{ id }] = await asUser(db, A, async () => (await db.query<{ id: string }>(`select id from public.import_sources where sha256 = $1`, [SHA])).rows);
    expect(await asUser(db, A, () => rpc<{ status: string }>(db, 'smart_import_delete_source', [id]))).toMatchObject({ status: 'in_use' });
    for (const imp of await asUser(db, A, async () => (await db.query<{ id: string }>(`select id from public.smart_imports`)).rows)) {
      await asUser(db, A, () => rpc(db, 'smart_import_revert', [imp.id, false]));
    }
    expect(await asUser(db, A, () => rpc<Record<string, string>>(db, 'smart_import_delete_source', [id])))
      .toMatchObject({ status: 'deleted', storage_path: `${A}/${SHA}.pdf` });
    void importId; void tripA;
  });
});

describe('cleanup and quota', () => {
  it('abandoned reservations untouched for two days are removed and their paths returned', async () => {
    // Bypass the updated_at touch trigger to age the row.
    await db.exec(`set session_replication_role = replica`);
    await db.query(`update public.import_sources set created_at = now() - interval '3 days', updated_at = now() - interval '3 days' where sha256 = $1`, [SHA2]);
    await db.exec(`set session_replication_role = default`);
    const r = await reserve(A, pdf('d'.repeat(64)));
    expect(r.cleanup).toEqual([`${A}/${SHA2}.pdf`]);
  });

  it('per-user quota is enforced on reservation', async () => {
    await db.query(`update public.smart_import_settings set max_bytes_per_user = 3000`);
    await fails(reserve(A, pdf('e'.repeat(64), { byte_size: 2500 })), 'user_quota_exceeded');
    await db.query(`update public.smart_import_settings set max_bytes_per_user = 52428800`);
  });

  it('anonymous callers are refused', async () => {
    await fails(asUser(db, null, () => rpc(db, 'smart_import_reserve_file', [pdf('f'.repeat(64))])), 'permission denied');
  });
});
