// Boots an in-process Postgres (PGlite, WASM) with minimal Supabase stand-ins
// (auth.users, auth.uid(), storage.objects/buckets, roles) and applies the
// repo's schema + every migration in order. Lets us run the real migration
// SQL, RLS policies and RPC functions without Docker or a cloud project.
// Nothing here touches any real Supabase instance.

import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

export const SUPABASE_STUBS = `
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;

create schema storage;
create table storage.buckets (
  id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb
);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
$$;
grant usage on schema storage to anon, authenticated;
grant all on storage.objects to authenticated;
grant select on storage.buckets to authenticated;
`;

// Supabase grants table privileges to these roles by default; RLS decides.
export const SUPABASE_GRANTS = `
grant usage on schema public to anon, authenticated;
grant all on all tables in schema public to anon, authenticated;
`;

// Schema + migrations, in the order bootDatabase applies them (also used by
// the real-Postgres concurrency tests).
export function databaseScripts(opts: { skip?: string } = {}): { schema: string; migrations: Array<{ name: string; sql: string }> } {
  const rawSchema = readFileSync(path.join(ROOT, 'supabase/schema.sql'), 'utf8');
  const schema = rawSchema.replace('create extension if not exists "pgcrypto";', '');
  const migrationsDir = path.join(ROOT, 'supabase/migrations');
  const lf = (t: string) => t.replace(/\r\n/g, '\n');
  const same = (sql: string) => lf(sql) === lf(rawSchema);
  const migrations = readdirSync(migrationsDir).filter(n => n.endsWith('.sql') && n !== opts.skip).sort()
    .map(name => ({ name, sql: readFileSync(path.join(migrationsDir, name), 'utf8') })).filter(m => !same(m.sql));
  return { schema, migrations };
}

export async function bootDatabase(opts: { skip?: string } = {}): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE_STUBS);
  // gen_random_uuid() is built into Postgres 13+; PGlite ships without pgcrypto.
  const rawSchema = readFileSync(path.join(ROOT, 'supabase/schema.sql'), 'utf8');
  const schema = rawSchema.replace('create extension if not exists "pgcrypto";', '');
  await db.exec(schema);
  const migrationsDir = path.join(ROOT, 'supabase/migrations');
  const sameAsSchema = (f: string) => readFileSync(path.join(migrationsDir, f), 'utf8').replace(/\r\n/g, '\n') === rawSchema.replace(/\r\n/g, '\n');
  // A local Supabase setup may keep a copy of schema.sql as its first
  // migration; it was already applied above.
  for (const f of readdirSync(migrationsDir).filter(n => n.endsWith('.sql') && n !== opts.skip && !sameAsSchema(n)).sort()) {
    await db.exec(SUPABASE_GRANTS); // mimic default privileges before each step
    await db.exec(readFileSync(path.join(migrationsDir, f), 'utf8'));
  }
  await db.exec(SUPABASE_GRANTS);
  return db;
}

export async function createUser(db: PGlite, id: string): Promise<void> {
  await db.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id.slice(0, 8)}@example.test`]);
}

// Run a callback as a signed-in Supabase user (role authenticated + jwt sub),
// so RLS and auth.uid() behave as they would from the browser client.
export async function asUser<T>(db: PGlite, userId: string | null, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${userId ? 'authenticated' : 'anon'}`);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId ?? '']);
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}

export async function rpc<T = unknown>(db: PGlite, fn: string, args: unknown[]): Promise<T> {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(', ');
  const res = await db.query<{ r: T }>(`select public.${fn}(${placeholders}) as r`, args);
  return res.rows[0].r;
}
