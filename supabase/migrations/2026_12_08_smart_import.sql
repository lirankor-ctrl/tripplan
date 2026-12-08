-- Smart Import (ייבוא חכם) — Phase 1 migration.
--
-- Run manually in the Supabase SQL editor AFTER backing up, and only after
-- review/approval. Every statement is additive and idempotent:
--   * new nullable columns only (no defaults that touch existing rows),
--   * new tables, functions, policies, and one new PRIVATE storage bucket,
--   * the only constraint change widens flights.transport_type to allow 'ferry'.
-- No existing row is updated, rewritten, or deleted by this script.
--
-- Until this migration is applied the app keeps working: storage.ts strips
-- the new optional columns from writes (PGRST204 fallback) and the Smart
-- Import screens show a "database not updated yet" message.
--
-- Security model:
--   * All new tables have RLS; clients may only SELECT their own rows.
--   * All writes to the import tables go through SECURITY DEFINER functions
--     that check auth.uid() and the ownership of every referenced trip,
--     booking, document, source and import explicitly. search_path is pinned
--     to '' and every object is schema-qualified.
--   * Execute is revoked from PUBLIC/anon and granted to authenticated only.

------------------------------------------------------------
-- 0) Settings (single row; editable only from the SQL editor / service role)
------------------------------------------------------------

create table if not exists public.smart_import_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default true,
  max_imports_per_day integer not null default 50,
  max_items_per_import integer not null default 30,
  max_text_chars integer not null default 100000,          -- ~100KB of pasted text
  max_file_bytes bigint not null default 10485760,          -- 10 MB per file
  max_bytes_per_user bigint not null default 52428800,      -- 50 MB per user
  max_total_bytes bigint not null default 524288000,        -- 500 MB app-wide cap
  updated_at timestamptz not null default now()
);

insert into public.smart_import_settings (id) values (true) on conflict (id) do nothing;

alter table public.smart_import_settings enable row level security;
drop policy if exists "smart_import_settings_read" on public.smart_import_settings;
create policy "smart_import_settings_read" on public.smart_import_settings
  for select to authenticated using (true);

------------------------------------------------------------
-- 1) Import tables
------------------------------------------------------------

create table if not exists public.smart_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_request_id uuid not null,                     -- idempotency key from the client
  preferred_trip_id uuid references public.trips(id) on delete set null,
  status text not null default 'processing' check (status in (
    'processing', 'imported', 'needs_review', 'duplicate', 'partial', 'failed', 'reverted'
  )),
  source_count integer not null default 0,
  item_count integer not null default 0,
  saved_count integer not null default 0,
  expense_count integer not null default 0,
  duplicate_count integer not null default 0,
  review_count integer not null default 0,
  errors jsonb not null default '[]'::jsonb,
  reverted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, client_request_id)
);

create index if not exists smart_imports_user_created_idx on public.smart_imports(user_id, created_at desc);

create table if not exists public.import_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('text', 'pdf', 'image')),
  description text,                                     -- filename or a short label
  mime_type text,
  byte_size bigint not null default 0 check (byte_size >= 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  raw_text text,                                        -- pasted email text (kind = 'text')
  storage_bucket text,                                  -- files (Phase 2): private bucket only
  storage_path text,
  upload_status text not null default 'none' check (upload_status in ('none', 'pending', 'uploaded', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, sha256)                              -- each original stored once per user
);

create index if not exists import_sources_user_idx on public.import_sources(user_id);

create table if not exists public.smart_import_source_links (
  import_id uuid not null references public.smart_imports(id) on delete cascade,
  source_id uuid not null references public.import_sources(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (import_id, source_id)
);

create table if not exists public.import_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  import_id uuid not null references public.smart_imports(id) on delete cascade,
  source_id uuid references public.import_sources(id) on delete set null,
  trip_id uuid references public.trips(id) on delete set null,
  position integer not null default 0,
  category text not null check (category in (
    'flight', 'hotel', 'car_rental', 'transfer', 'train', 'bus', 'ferry',
    'restaurant', 'activity', 'insurance', 'other_document'
  )),
  fingerprint text,
  status text not null default 'needs_review' check (status in (
    'saved', 'updated', 'needs_review', 'duplicate', 'skipped', 'failed', 'reverted', 'target_deleted'
  )),
  action text check (action is null or action in ('create', 'update', 'cancel')),
  target_table text check (target_table is null or target_table in ('flights', 'hotels', 'restaurants', 'events', 'trip_documents')),
  target_id uuid,
  document_id uuid references public.trip_documents(id) on delete set null,
  document_created boolean not null default false,
  extracted jsonb not null default '{}'::jsonb,         -- candidate data shown on the review screen
  issues jsonb not null default '[]'::jsonb,
  duplicate_of jsonb,                                   -- {table, id} of the suspected existing booking
  has_expense boolean not null default false,
  previous_snapshot jsonb,                              -- row before an approved update (for undo)
  saved_updated_at timestamptz,                         -- target.updated_at right after we wrote it
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists import_items_import_idx on public.import_items(import_id);
create index if not exists import_items_target_idx on public.import_items(target_table, target_id);
-- Idempotency / duplicate prevention: one live saved booking per fingerprint.
create unique index if not exists import_items_fingerprint_saved_uidx
  on public.import_items(user_id, fingerprint) where status = 'saved' and fingerprint is not null;

do $$
declare t text;
begin
  foreach t in array array['smart_imports', 'import_sources', 'import_items'] loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;

alter table public.smart_imports enable row level security;
alter table public.import_sources enable row level security;
alter table public.smart_import_source_links enable row level security;
alter table public.import_items enable row level security;

-- Read-only for clients; every write goes through the functions below.
drop policy if exists "smart_imports_select_own" on public.smart_imports;
create policy "smart_imports_select_own" on public.smart_imports
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists "import_sources_select_own" on public.import_sources;
create policy "import_sources_select_own" on public.import_sources
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists "smart_import_source_links_select_own" on public.smart_import_source_links;
create policy "smart_import_source_links_select_own" on public.smart_import_source_links
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists "import_items_select_own" on public.import_items;
create policy "import_items_select_own" on public.import_items
  for select to authenticated using (auth.uid() = user_id);

------------------------------------------------------------
-- 2) Additive columns on existing tables (nullable, no defaults)
------------------------------------------------------------

alter table public.flights drop constraint if exists flights_transport_type_check;
alter table public.flights add constraint flights_transport_type_check
  check (transport_type in ('flight', 'train', 'bus', 'car', 'ferry', 'other'));

alter table public.flights
  add column if not exists flight_number text,
  add column if not exists arrival_date date,
  add column if not exists arrival_time text,
  add column if not exists booking_reference text,
  add column if not exists provider text,
  add column if not exists booking_status text,
  add column if not exists details jsonb,
  add column if not exists import_source_id uuid references public.import_sources(id) on delete set null;

alter table public.hotels
  add column if not exists booking_reference text,
  add column if not exists provider text,
  add column if not exists booking_status text,
  add column if not exists details jsonb,
  add column if not exists import_source_id uuid references public.import_sources(id) on delete set null;

alter table public.restaurants
  add column if not exists price text,
  add column if not exists booking_reference text,
  add column if not exists provider text,
  add column if not exists booking_status text,
  add column if not exists details jsonb,
  add column if not exists import_source_id uuid references public.import_sources(id) on delete set null;

alter table public.events
  add column if not exists price text,
  add column if not exists booking_reference text,
  add column if not exists provider text,
  add column if not exists booking_status text,
  add column if not exists details jsonb,
  add column if not exists import_source_id uuid references public.import_sources(id) on delete set null;

alter table public.trip_documents
  add column if not exists storage_bucket text,          -- NULL = legacy 'trip-documents' bucket
  add column if not exists import_source_id uuid references public.import_sources(id) on delete set null;

-- Store a source once per trip in the Documents module.
create unique index if not exists trip_documents_trip_source_uidx
  on public.trip_documents(trip_id, import_source_id) where import_source_id is not null;

do $$
declare t text;
begin
  foreach t in array array['flights', 'hotels', 'restaurants', 'events'] loop
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_booking_status_check');
    execute format(
      'alter table public.%I add constraint %I check (booking_status is null or booking_status in (''confirmed'', ''pending'', ''cancelled''))',
      t, t || '_booking_status_check');
  end loop;
end $$;

------------------------------------------------------------
-- 3) Internal helpers (not callable by clients)
------------------------------------------------------------

create or replace function public._si_uid()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v uuid := auth.uid();
begin
  if v is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  return v;
end $$;

-- Trimmed text from a jsonb key, NULL when empty, length-capped.
create or replace function public._si_txt(p jsonb, k text, maxlen integer default 500)
returns text language sql immutable set search_path = '' as $$
  select left(nullif(btrim(p->>k), ''), maxlen)
$$;

create or replace function public._si_date(p jsonb, k text)
returns date language plpgsql immutable set search_path = '' as $$
declare v text := nullif(btrim(p->>k), '');
begin
  if v is null then return null; end if;
  if v !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'invalid_date:%', k using errcode = '22007'; end if;
  return v::date;
end $$;

create or replace function public._si_time(p jsonb, k text)
returns text language plpgsql immutable set search_path = '' as $$
declare v text := nullif(btrim(p->>k), '');
begin
  if v is null then return null; end if;
  if v !~ '^([01]\d|2[0-3]):[0-5]\d$' then raise exception 'invalid_time:%', k using errcode = '22007'; end if;
  return v;
end $$;

create or replace function public._si_status(p jsonb)
returns text language plpgsql immutable set search_path = '' as $$
declare v text := nullif(btrim(p->>'booking_status'), '');
begin
  if v is null or v in ('confirmed', 'pending', 'cancelled') then return v; end if;
  raise exception 'invalid_booking_status' using errcode = '22023';
end $$;

create or replace function public._si_assert_trip(p_uid uuid, p_trip uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_trip is null or not exists (select 1 from public.trips t where t.id = p_trip and t.user_id = p_uid) then
    raise exception 'trip_not_found' using errcode = '42501';
  end if;
end $$;

-- updated_at of a booking row owned by p_uid (NULL when missing / not owned).
create or replace function public._si_target_updated_at(p_uid uuid, p_table text, p_id uuid)
returns timestamptz language plpgsql stable security definer set search_path = '' as $$
declare v timestamptz;
begin
  case p_table
    when 'flights' then select updated_at into v from public.flights where id = p_id and user_id = p_uid;
    when 'hotels' then select updated_at into v from public.hotels where id = p_id and user_id = p_uid;
    when 'restaurants' then select updated_at into v from public.restaurants where id = p_id and user_id = p_uid;
    when 'events' then select updated_at into v from public.events where id = p_id and user_id = p_uid;
    when 'trip_documents' then select updated_at into v from public.trip_documents where id = p_id and user_id = p_uid;
    else raise exception 'invalid_target_table' using errcode = '22023';
  end case;
  return v;
end $$;

create or replace function public._si_target_row(p_uid uuid, p_table text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  case p_table
    when 'flights' then select to_jsonb(x) into v from public.flights x where id = p_id and user_id = p_uid;
    when 'hotels' then select to_jsonb(x) into v from public.hotels x where id = p_id and user_id = p_uid;
    when 'restaurants' then select to_jsonb(x) into v from public.restaurants x where id = p_id and user_id = p_uid;
    when 'events' then select to_jsonb(x) into v from public.events x where id = p_id and user_id = p_uid;
    else raise exception 'invalid_target_table' using errcode = '22023';
  end case;
  return v;
end $$;

-- Insert one booking row. Only whitelisted columns are read from p (never
-- id / user_id / trip_id / timestamps), so client JSON can't target another
-- user or table.
create or replace function public._si_insert_booking(
  p_uid uuid, p_table text, p_trip uuid, p jsonb, p_source uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform public._si_assert_trip(p_uid, p_trip);
  case p_table
    when 'flights' then
      insert into public.flights (
        user_id, trip_id, type, transport_type, airline, departure_airport, arrival_airport,
        departure_date, departure_time, price, flight_number, arrival_date, arrival_time,
        booking_reference, provider, booking_status, details, import_source_id
      ) values (
        p_uid, p_trip,
        case when p->>'type' = 'internal' then 'internal' else 'international' end,
        coalesce(public._si_txt(p, 'transport_type', 20), 'flight'),
        public._si_txt(p, 'airline'), public._si_txt(p, 'departure_airport'), public._si_txt(p, 'arrival_airport'),
        public._si_date(p, 'departure_date'), public._si_time(p, 'departure_time'), public._si_txt(p, 'price', 60),
        public._si_txt(p, 'flight_number', 20), public._si_date(p, 'arrival_date'), public._si_time(p, 'arrival_time'),
        public._si_txt(p, 'booking_reference', 80), public._si_txt(p, 'provider', 120), public._si_status(p),
        nullif(p->'details', 'null'::jsonb), p_source
      ) returning id into v_id;
    when 'hotels' then
      insert into public.hotels (
        user_id, trip_id, city, hotel_name, arrival_date, departure_date, notes, price,
        booking_reference, provider, booking_status, details, import_source_id
      ) values (
        p_uid, p_trip, public._si_txt(p, 'city'), public._si_txt(p, 'hotel_name'),
        public._si_date(p, 'arrival_date'), public._si_date(p, 'departure_date'),
        public._si_txt(p, 'notes', 4000), public._si_txt(p, 'price', 60),
        public._si_txt(p, 'booking_reference', 80), public._si_txt(p, 'provider', 120), public._si_status(p),
        nullif(p->'details', 'null'::jsonb), p_source
      ) returning id into v_id;
    when 'restaurants' then
      insert into public.restaurants (
        user_id, trip_id, city, name, date, time, location, notes, price,
        booking_reference, provider, booking_status, details, import_source_id
      ) values (
        p_uid, p_trip, public._si_txt(p, 'city'), coalesce(public._si_txt(p, 'name'), 'מסעדה'),
        public._si_date(p, 'date'), public._si_time(p, 'time'), public._si_txt(p, 'location'),
        public._si_txt(p, 'notes', 4000), public._si_txt(p, 'price', 60),
        public._si_txt(p, 'booking_reference', 80), public._si_txt(p, 'provider', 120), public._si_status(p),
        nullif(p->'details', 'null'::jsonb), p_source
      ) returning id into v_id;
    when 'events' then
      insert into public.events (
        user_id, trip_id, city, name, date, time, location, notes, price, activity_type,
        booking_reference, provider, booking_status, details, import_source_id
      ) values (
        p_uid, p_trip, public._si_txt(p, 'city'), coalesce(public._si_txt(p, 'name'), 'פעילות'),
        public._si_date(p, 'date'), public._si_time(p, 'time'), public._si_txt(p, 'location'),
        public._si_txt(p, 'notes', 4000), public._si_txt(p, 'price', 60), public._si_txt(p, 'activity_type', 40),
        public._si_txt(p, 'booking_reference', 80), public._si_txt(p, 'provider', 120), public._si_status(p),
        nullif(p->'details', 'null'::jsonb), p_source
      ) returning id into v_id;
    when 'trip_documents' then
      insert into public.trip_documents (user_id, trip_id, name, category, notes, import_source_id)
      values (
        p_uid, p_trip, coalesce(public._si_txt(p, 'name', 200), 'מסמך מיובא'),
        case when p->>'category' in ('passport', 'insurance', 'flight_ticket', 'hotel_booking', 'car_rental', 'event_ticket', 'visa', 'other')
          then p->>'category' else 'other' end,
        public._si_txt(p, 'notes', 4000), null
      ) returning id into v_id;
    else
      raise exception 'invalid_target_table' using errcode = '22023';
  end case;
  return v_id;
end $$;

-- Apply a column patch (only keys present in p are changed; whitelisted).
-- Used for approved updates/cancellations and for restoring snapshots on undo.
create or replace function public._si_update_booking(p_uid uuid, p_table text, p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  case p_table
    when 'flights' then
      update public.flights set
        airline = case when p ? 'airline' then public._si_txt(p, 'airline') else airline end,
        departure_airport = case when p ? 'departure_airport' then public._si_txt(p, 'departure_airport') else departure_airport end,
        arrival_airport = case when p ? 'arrival_airport' then public._si_txt(p, 'arrival_airport') else arrival_airport end,
        departure_date = case when p ? 'departure_date' then public._si_date(p, 'departure_date') else departure_date end,
        departure_time = case when p ? 'departure_time' then public._si_time(p, 'departure_time') else departure_time end,
        arrival_date = case when p ? 'arrival_date' then public._si_date(p, 'arrival_date') else arrival_date end,
        arrival_time = case when p ? 'arrival_time' then public._si_time(p, 'arrival_time') else arrival_time end,
        flight_number = case when p ? 'flight_number' then public._si_txt(p, 'flight_number', 20) else flight_number end,
        price = case when p ? 'price' then public._si_txt(p, 'price', 60) else price end,
        booking_reference = case when p ? 'booking_reference' then public._si_txt(p, 'booking_reference', 80) else booking_reference end,
        provider = case when p ? 'provider' then public._si_txt(p, 'provider', 120) else provider end,
        booking_status = case when p ? 'booking_status' then public._si_status(p) else booking_status end,
        details = case when p ? 'details' then nullif(p->'details', 'null'::jsonb) else details end
      where id = p_id and user_id = p_uid;
    when 'hotels' then
      update public.hotels set
        city = case when p ? 'city' then public._si_txt(p, 'city') else city end,
        hotel_name = case when p ? 'hotel_name' then public._si_txt(p, 'hotel_name') else hotel_name end,
        arrival_date = case when p ? 'arrival_date' then public._si_date(p, 'arrival_date') else arrival_date end,
        departure_date = case when p ? 'departure_date' then public._si_date(p, 'departure_date') else departure_date end,
        notes = case when p ? 'notes' then public._si_txt(p, 'notes', 4000) else notes end,
        price = case when p ? 'price' then public._si_txt(p, 'price', 60) else price end,
        booking_reference = case when p ? 'booking_reference' then public._si_txt(p, 'booking_reference', 80) else booking_reference end,
        provider = case when p ? 'provider' then public._si_txt(p, 'provider', 120) else provider end,
        booking_status = case when p ? 'booking_status' then public._si_status(p) else booking_status end,
        details = case when p ? 'details' then nullif(p->'details', 'null'::jsonb) else details end
      where id = p_id and user_id = p_uid;
    when 'restaurants' then
      update public.restaurants set
        city = case when p ? 'city' then public._si_txt(p, 'city') else city end,
        name = case when p ? 'name' then coalesce(public._si_txt(p, 'name'), name) else name end,
        date = case when p ? 'date' then public._si_date(p, 'date') else date end,
        time = case when p ? 'time' then public._si_time(p, 'time') else time end,
        location = case when p ? 'location' then public._si_txt(p, 'location') else location end,
        notes = case when p ? 'notes' then public._si_txt(p, 'notes', 4000) else notes end,
        price = case when p ? 'price' then public._si_txt(p, 'price', 60) else price end,
        booking_reference = case when p ? 'booking_reference' then public._si_txt(p, 'booking_reference', 80) else booking_reference end,
        provider = case when p ? 'provider' then public._si_txt(p, 'provider', 120) else provider end,
        booking_status = case when p ? 'booking_status' then public._si_status(p) else booking_status end,
        details = case when p ? 'details' then nullif(p->'details', 'null'::jsonb) else details end
      where id = p_id and user_id = p_uid;
    when 'events' then
      update public.events set
        city = case when p ? 'city' then public._si_txt(p, 'city') else city end,
        name = case when p ? 'name' then coalesce(public._si_txt(p, 'name'), name) else name end,
        date = case when p ? 'date' then public._si_date(p, 'date') else date end,
        time = case when p ? 'time' then public._si_time(p, 'time') else time end,
        location = case when p ? 'location' then public._si_txt(p, 'location') else location end,
        notes = case when p ? 'notes' then public._si_txt(p, 'notes', 4000) else notes end,
        price = case when p ? 'price' then public._si_txt(p, 'price', 60) else price end,
        activity_type = case when p ? 'activity_type' then public._si_txt(p, 'activity_type', 40) else activity_type end,
        booking_reference = case when p ? 'booking_reference' then public._si_txt(p, 'booking_reference', 80) else booking_reference end,
        provider = case when p ? 'provider' then public._si_txt(p, 'provider', 120) else provider end,
        booking_status = case when p ? 'booking_status' then public._si_status(p) else booking_status end,
        details = case when p ? 'details' then nullif(p->'details', 'null'::jsonb) else details end
      where id = p_id and user_id = p_uid;
    else
      raise exception 'invalid_target_table' using errcode = '22023';
  end case;
  if not found then raise exception 'booking_not_found' using errcode = '42501'; end if;
end $$;

-- Undo of an approved update: put back the exact previous row (all user
-- columns) from the snapshot. Uses jsonb_populate_record so legacy values
-- (e.g. free-form times) are restored verbatim, never re-validated.
create or replace function public._si_restore_booking(p_uid uuid, p_table text, p_id uuid, p_snap jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  case p_table
    when 'flights' then
      update public.flights f set (type, transport_type, airline, departure_airport, arrival_airport,
          departure_date, departure_time, price, flight_number, arrival_date, arrival_time,
          booking_reference, provider, booking_status, details, import_source_id)
        = (select s.type, s.transport_type, s.airline, s.departure_airport, s.arrival_airport,
          s.departure_date, s.departure_time, s.price, s.flight_number, s.arrival_date, s.arrival_time,
          s.booking_reference, s.provider, s.booking_status, s.details, s.import_source_id
          from jsonb_populate_record(null::public.flights, p_snap) s)
      where f.id = p_id and f.user_id = p_uid;
    when 'hotels' then
      update public.hotels h set (city, hotel_name, arrival_date, departure_date, notes, price,
          booking_reference, provider, booking_status, details, import_source_id)
        = (select s.city, s.hotel_name, s.arrival_date, s.departure_date, s.notes, s.price,
          s.booking_reference, s.provider, s.booking_status, s.details, s.import_source_id
          from jsonb_populate_record(null::public.hotels, p_snap) s)
      where h.id = p_id and h.user_id = p_uid;
    when 'restaurants' then
      update public.restaurants r set (city, name, date, time, location, notes, image_url, price,
          booking_reference, provider, booking_status, details, import_source_id)
        = (select s.city, s.name, s.date, s.time, s.location, s.notes, s.image_url, s.price,
          s.booking_reference, s.provider, s.booking_status, s.details, s.import_source_id
          from jsonb_populate_record(null::public.restaurants, p_snap) s)
      where r.id = p_id and r.user_id = p_uid;
    when 'events' then
      update public.events e set (city, name, date, time, location, notes, image_url, price, activity_type,
          booking_reference, provider, booking_status, details, import_source_id)
        = (select s.city, s.name, s.date, s.time, s.location, s.notes, s.image_url, s.price, s.activity_type,
          s.booking_reference, s.provider, s.booking_status, s.details, s.import_source_id
          from jsonb_populate_record(null::public.events, p_snap) s)
      where e.id = p_id and e.user_id = p_uid;
    else
      raise exception 'invalid_target_table' using errcode = '22023';
  end case;
end $$;

create or replace function public._si_delete_target(p_uid uuid, p_table text, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  case p_table
    when 'flights' then delete from public.flights where id = p_id and user_id = p_uid;
    when 'hotels' then delete from public.hotels where id = p_id and user_id = p_uid;
    when 'restaurants' then delete from public.restaurants where id = p_id and user_id = p_uid;
    when 'events' then delete from public.events where id = p_id and user_id = p_uid;
    when 'trip_documents' then delete from public.trip_documents where id = p_id and user_id = p_uid;
    else raise exception 'invalid_target_table' using errcode = '22023';
  end case;
end $$;

-- Find-or-create the Documents-module row that points at a source for a trip.
create or replace function public._si_ensure_document(
  p_uid uuid, p_trip uuid, p_source uuid, p_category text, p_name text
) returns table (document_id uuid, created boolean)
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if p_source is null then return; end if;
  select d.id into v from public.trip_documents d
    where d.trip_id = p_trip and d.import_source_id = p_source and d.user_id = p_uid;
  if v is not null then
    document_id := v; created := false; return next; return;
  end if;
  insert into public.trip_documents (user_id, trip_id, name, category, import_source_id, notes)
  values (
    p_uid, p_trip, left(coalesce(nullif(btrim(p_name), ''), 'אישור הזמנה'), 200),
    case when p_category in ('passport', 'insurance', 'flight_ticket', 'hotel_booking', 'car_rental', 'event_ticket', 'visa', 'other')
      then p_category else 'other' end,
    p_source, 'יובא בייבוא חכם'
  ) returning id into v;
  document_id := v; created := true; return next;
end $$;

-- Save one item's booking (create). Assumes caller locked/validated the item.
create or replace function public._si_save_item(
  p_uid uuid, p_item uuid, p_trip uuid, p_table text, p_booking jsonb,
  p_fingerprint text, p_has_expense boolean, p_doc_category text, p_doc_name text,
  p_force boolean default false
) returns text language plpgsql security definer set search_path = '' as $$
declare
  v_fp text := p_fingerprint;
  v_source uuid; v_target uuid; v_doc record; v_existing record; v_ref text;
begin
  select source_id into v_source from public.import_items where id = p_item and user_id = p_uid;
  perform public._si_assert_trip(p_uid, p_trip);

  -- "Save anyway" after the user reviewed a suspected duplicate: keep the
  -- fingerprint unique so the idempotency index still holds.
  if p_force and v_fp is not null then v_fp := left(v_fp, 250) || '#' || p_item::text; end if;

  -- Fingerprint already saved by an earlier import → duplicate (unless its target was deleted).
  if v_fp is not null and not p_force then
    select i.id, i.target_table, i.target_id into v_existing
      from public.import_items i
      where i.user_id = p_uid and i.fingerprint = v_fp and i.status = 'saved' and i.id <> p_item
      for update;
    if found then
      if public._si_target_updated_at(p_uid, v_existing.target_table, v_existing.target_id) is not null then
        update public.import_items set status = 'duplicate',
          duplicate_of = jsonb_build_object('table', v_existing.target_table, 'id', v_existing.target_id)
          where id = p_item;
        return 'duplicate';
      end if;
      update public.import_items set status = 'target_deleted' where id = v_existing.id;
    end if;
  end if;

  if p_table = 'trip_documents' then
    -- Insurance / other documents live only in the Documents module.
    select * into v_doc from public._si_ensure_document(p_uid, p_trip, v_source, p_doc_category, p_doc_name);
    if v_doc.document_id is null then
      v_target := public._si_insert_booking(p_uid, 'trip_documents', p_trip, p_booking, null);
      v_doc.document_id := v_target; v_doc.created := true;
    else
      v_target := v_doc.document_id;
    end if;
    if p_booking ? 'notes' and v_doc.created then
      update public.trip_documents set notes = public._si_txt(p_booking, 'notes', 4000)
        where id = v_target and user_id = p_uid;
    end if;
  else
    -- Same booking reference already in this trip/table → never create a second copy.
    v_ref := public._si_txt(p_booking, 'booking_reference', 80);
    if v_ref is not null and p_table <> 'flights' and not p_force then
      if exists (
        select 1 from public.hotels h where p_table = 'hotels' and h.user_id = p_uid and h.trip_id = p_trip and lower(h.booking_reference) = lower(v_ref)
        union all
        select 1 from public.restaurants r where p_table = 'restaurants' and r.user_id = p_uid and r.trip_id = p_trip and lower(r.booking_reference) = lower(v_ref)
        union all
        select 1 from public.events e where p_table = 'events' and e.user_id = p_uid and e.trip_id = p_trip and lower(e.booking_reference) = lower(v_ref)
      ) then
        update public.import_items set status = 'needs_review',
          issues = issues || '[{"field":"booking_reference","code":"possible_duplicate"}]'::jsonb
          where id = p_item;
        return 'needs_review';
      end if;
    end if;
    v_target := public._si_insert_booking(p_uid, p_table, p_trip, p_booking, v_source);
    select * into v_doc from public._si_ensure_document(p_uid, p_trip, v_source, p_doc_category, p_doc_name);
  end if;

  update public.import_items set
    status = 'saved', action = 'create', trip_id = p_trip, target_table = p_table, target_id = v_target,
    fingerprint = v_fp, has_expense = coalesce(p_has_expense, false) and p_table <> 'trip_documents',
    document_id = v_doc.document_id, document_created = coalesce(v_doc.created, false),
    extracted = extracted || jsonb_build_object('saved_booking', p_booking),
    saved_updated_at = public._si_target_updated_at(p_uid, p_table, v_target)
  where id = p_item and user_id = p_uid;
  return 'saved';
end $$;

-- Recompute counters and the overall status of an import.
create or replace function public._si_refresh_import(p_uid uuid, p_import uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare c record; v_status text;
begin
  select
    count(*) as total,
    count(*) filter (where status in ('saved', 'updated')) as saved,
    count(*) filter (where status in ('saved') and has_expense) as expenses,
    count(*) filter (where status = 'duplicate') as dups,
    count(*) filter (where status = 'needs_review') as review,
    count(*) filter (where status = 'failed') as failed,
    count(*) filter (where status = 'reverted') as reverted
  into c from public.import_items where import_id = p_import and user_id = p_uid;

  v_status := case
    when c.total > 0 and c.reverted = c.total then 'reverted'
    when c.total = 0 then 'failed'
    when c.review > 0 and c.saved > 0 then 'partial'
    when c.review > 0 then 'needs_review'
    when c.failed > 0 and c.saved > 0 then 'partial'
    when c.failed > 0 and c.saved = 0 and c.dups = 0 then 'failed'
    when c.saved = 0 and c.dups > 0 then 'duplicate'
    else 'imported'
  end;

  update public.smart_imports set
    item_count = c.total, saved_count = c.saved, expense_count = c.expenses,
    duplicate_count = c.dups, review_count = c.review, status = v_status
  where id = p_import and user_id = p_uid and status <> 'reverted';
end $$;

------------------------------------------------------------
-- 4) Public RPCs (authenticated only)
------------------------------------------------------------

-- Commit an analysed import in ONE transaction:
--   p = {
--     client_request_id: uuid,                  -- idempotency key
--     preferred_trip_id: uuid | null,
--     sources: [{ ref, kind:'text', description, sha256, raw_text }],
--     items:   [{ source_ref, position, category, fingerprint, trip_id, auto_save,
--                 target_table, booking, has_expense, extracted, issues,
--                 duplicate_of, doc_category, doc_name }]
--   }
-- Re-sending the same client_request_id returns the existing import unchanged.
create or replace function public.smart_import_commit(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public._si_uid();
  s public.smart_import_settings;
  v_import uuid; v_req uuid; v_pref uuid;
  v_src jsonb; v_item jsonb; v_src_id uuid; v_item_id uuid; v_trip uuid;
  v_refs jsonb := '{}'::jsonb; v_bytes bigint; v_used bigint; v_total bigint;
  v_result text; v_results jsonb := '[]'::jsonb;
begin
  select * into s from public.smart_import_settings where id;
  if s is null or not s.enabled then raise exception 'smart_import_disabled' using errcode = '42501'; end if;

  v_req := (p->>'client_request_id')::uuid;
  if v_req is null then raise exception 'missing_client_request_id' using errcode = '22023'; end if;

  select id into v_import from public.smart_imports where user_id = v_uid and client_request_id = v_req;
  if v_import is not null then
    return jsonb_build_object('import_id', v_import, 'replayed', true);
  end if;

  if (select count(*) from public.smart_imports where user_id = v_uid and created_at > now() - interval '1 day')
     >= s.max_imports_per_day then
    raise exception 'rate_limited' using errcode = '53400';
  end if;
  if jsonb_array_length(coalesce(p->'items', '[]'::jsonb)) > s.max_items_per_import then
    raise exception 'too_many_items' using errcode = '54000';
  end if;

  v_pref := nullif(p->>'preferred_trip_id', '')::uuid;
  if v_pref is not null then perform public._si_assert_trip(v_uid, v_pref); end if;

  insert into public.smart_imports (user_id, client_request_id, preferred_trip_id, status)
  values (v_uid, v_req, v_pref, 'processing') returning id into v_import;

  -- Sources: stored once per user (sha256). Quotas are checked per user and app-wide.
  for v_src in select * from jsonb_array_elements(coalesce(p->'sources', '[]'::jsonb)) loop
    if coalesce(v_src->>'kind', 'text') <> 'text' then
      raise exception 'unsupported_source_kind' using errcode = '22023';
    end if;
    if length(coalesce(v_src->>'raw_text', '')) > s.max_text_chars then
      raise exception 'text_too_long' using errcode = '54000';
    end if;
    select id into v_src_id from public.import_sources where user_id = v_uid and sha256 = v_src->>'sha256';
    if v_src_id is null then
      v_bytes := octet_length(coalesce(v_src->>'raw_text', ''));
      select coalesce(sum(byte_size), 0) into v_used from public.import_sources where user_id = v_uid;
      select coalesce(sum(byte_size), 0) into v_total from public.import_sources;
      if v_used + v_bytes > s.max_bytes_per_user then raise exception 'user_quota_exceeded' using errcode = '53400'; end if;
      if v_total + v_bytes > s.max_total_bytes then raise exception 'app_quota_exceeded' using errcode = '53400'; end if;
      insert into public.import_sources (user_id, kind, description, mime_type, byte_size, sha256, raw_text)
      values (v_uid, 'text', public._si_txt(v_src, 'description', 200), 'text/plain', v_bytes,
              v_src->>'sha256', v_src->>'raw_text')
      returning id into v_src_id;
    end if;
    insert into public.smart_import_source_links (import_id, source_id, user_id)
      values (v_import, v_src_id, v_uid) on conflict do nothing;
    v_refs := v_refs || jsonb_build_object(coalesce(v_src->>'ref', '0'), v_src_id);
  end loop;

  for v_item in select * from jsonb_array_elements(coalesce(p->'items', '[]'::jsonb)) loop
    v_trip := nullif(v_item->>'trip_id', '')::uuid;
    if v_trip is not null then perform public._si_assert_trip(v_uid, v_trip); end if;

    insert into public.import_items (
      user_id, import_id, source_id, trip_id, position, category, fingerprint, status,
      target_table, extracted, issues, duplicate_of
    ) values (
      v_uid, v_import, nullif(v_refs->>coalesce(v_item->>'source_ref', '0'), '')::uuid, v_trip,
      coalesce((v_item->>'position')::integer, 0), v_item->>'category',
      public._si_txt(v_item, 'fingerprint', 300),
      case when v_item->>'status' in ('duplicate', 'skipped', 'failed') then v_item->>'status' else 'needs_review' end,
      nullif(v_item->>'target_table', ''),
      coalesce(v_item->'extracted', '{}'::jsonb), coalesce(v_item->'issues', '[]'::jsonb),
      v_item->'duplicate_of'
    ) returning id into v_item_id;

    v_result := 'needs_review';
    if coalesce((v_item->>'auto_save')::boolean, false) and v_trip is not null
       and coalesce(v_item->>'status', '') not in ('duplicate', 'skipped', 'failed') then
      v_result := public._si_save_item(
        v_uid, v_item_id, v_trip, v_item->>'target_table', coalesce(v_item->'booking', '{}'::jsonb),
        public._si_txt(v_item, 'fingerprint', 300), coalesce((v_item->>'has_expense')::boolean, false),
        v_item->>'doc_category', v_item->>'doc_name');
    elsif v_item->>'status' in ('duplicate', 'skipped', 'failed') then
      v_result := v_item->>'status';
    end if;
    v_results := v_results || jsonb_build_object('item_id', v_item_id, 'position', v_item->'position', 'result', v_result);
  end loop;

  update public.smart_imports set source_count = (
    select count(*) from public.smart_import_source_links where import_id = v_import)
  where id = v_import;
  perform public._si_refresh_import(v_uid, v_import);
  return jsonb_build_object('import_id', v_import, 'replayed', false, 'items', v_results);
end $$;

-- Save a reviewed item (user confirmed / corrected the fields).
create or replace function public.smart_import_save_item(
  p_item_id uuid, p_trip_id uuid, p_target_table text, p_booking jsonb,
  p_fingerprint text, p_has_expense boolean, p_doc_category text, p_doc_name text,
  p_force boolean default false
) returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._si_uid(); v_item record; v_result text;
begin
  select * into v_item from public.import_items where id = p_item_id and user_id = v_uid for update;
  if not found then raise exception 'item_not_found' using errcode = '42501'; end if;
  if v_item.status in ('saved', 'updated') then return v_item.status; end if;   -- idempotent retry
  if v_item.status = 'reverted' then raise exception 'item_reverted' using errcode = '22023'; end if;
  if exists (select 1 from public.smart_imports where id = v_item.import_id and status = 'reverted') then
    raise exception 'import_reverted' using errcode = '22023';
  end if;
  v_result := public._si_save_item(v_uid, p_item_id, p_trip_id, p_target_table, coalesce(p_booking, '{}'::jsonb),
    p_fingerprint, p_has_expense, p_doc_category, p_doc_name, coalesce(p_force, false));
  perform public._si_refresh_import(v_uid, v_item.import_id);
  return v_result;
end $$;

-- Apply an approved change to an EXISTING booking (update or cancellation).
-- Stores the full previous row so undo can restore it.
create or replace function public.smart_import_apply_update(
  p_item_id uuid, p_target_table text, p_target_id uuid, p_patch jsonb, p_action text
) returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._si_uid(); v_item record; v_prev jsonb;
begin
  if p_action not in ('update', 'cancel') then raise exception 'invalid_action' using errcode = '22023'; end if;
  if p_target_table not in ('flights', 'hotels', 'restaurants', 'events') then
    raise exception 'invalid_target_table' using errcode = '22023';
  end if;
  select * into v_item from public.import_items where id = p_item_id and user_id = v_uid for update;
  if not found then raise exception 'item_not_found' using errcode = '42501'; end if;
  if v_item.status in ('saved', 'updated') then return v_item.status; end if;
  if v_item.status = 'reverted' then raise exception 'item_reverted' using errcode = '22023'; end if;

  v_prev := public._si_target_row(v_uid, p_target_table, p_target_id);
  if v_prev is null then raise exception 'booking_not_found' using errcode = '42501'; end if;

  perform public._si_update_booking(v_uid, p_target_table, p_target_id, coalesce(p_patch, '{}'::jsonb));

  update public.import_items set
    status = 'updated', action = p_action, target_table = p_target_table, target_id = p_target_id,
    trip_id = (v_prev->>'trip_id')::uuid, previous_snapshot = v_prev,
    extracted = extracted || jsonb_build_object('applied_patch', p_patch),
    saved_updated_at = public._si_target_updated_at(v_uid, p_target_table, p_target_id)
  where id = p_item_id;
  perform public._si_refresh_import(v_uid, v_item.import_id);
  return 'updated';
end $$;

create or replace function public.smart_import_skip_item(p_item_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._si_uid(); v_item record;
begin
  select * into v_item from public.import_items where id = p_item_id and user_id = v_uid for update;
  if not found then raise exception 'item_not_found' using errcode = '42501'; end if;
  if v_item.status not in ('needs_review', 'duplicate', 'failed') then return v_item.status; end if;
  update public.import_items set status = 'skipped' where id = p_item_id;
  perform public._si_refresh_import(v_uid, v_item.import_id);
  return 'skipped';
end $$;

-- Undo an import. Without p_force, returns {status:'confirm_required', modified:[...]}
-- when a booking was edited after the import, and changes nothing.
create or replace function public.smart_import_revert(p_import_id uuid, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public._si_uid(); v_imp record; it record;
  v_now timestamptz; v_modified jsonb := '[]'::jsonb; v_removed integer := 0; v_restored integer := 0;
begin
  select * into v_imp from public.smart_imports where id = p_import_id and user_id = v_uid for update;
  if not found then raise exception 'import_not_found' using errcode = '42501'; end if;
  if v_imp.status = 'reverted' then return jsonb_build_object('status', 'already_reverted'); end if;

  for it in select * from public.import_items
            where import_id = p_import_id and user_id = v_uid and status in ('saved', 'updated') loop
    v_now := public._si_target_updated_at(v_uid, it.target_table, it.target_id);
    if v_now is not null and it.saved_updated_at is not null and v_now > it.saved_updated_at then
      v_modified := v_modified || jsonb_build_object('item_id', it.id, 'table', it.target_table, 'id', it.target_id);
    end if;
  end loop;
  if jsonb_array_length(v_modified) > 0 and not coalesce(p_force, false) then
    return jsonb_build_object('status', 'confirm_required', 'modified', v_modified);
  end if;

  for it in select * from public.import_items
            where import_id = p_import_id and user_id = v_uid and status in ('saved', 'updated')
            order by position desc for update loop
    if it.status = 'saved' and it.target_table <> 'trip_documents' then
      perform public._si_delete_target(v_uid, it.target_table, it.target_id);
      v_removed := v_removed + 1;
    elsif it.status = 'updated' and it.previous_snapshot is not null then
      if public._si_target_updated_at(v_uid, it.target_table, it.target_id) is not null then
        perform public._si_restore_booking(v_uid, it.target_table, it.target_id, it.previous_snapshot);
        v_restored := v_restored + 1;
      end if;
    end if;
    update public.import_items set status = 'reverted' where id = it.id;
  end loop;

  -- Remove Documents-module rows this import created, unless another live
  -- (saved/updated) item from any import still points at the same row.
  for it in select distinct document_id from public.import_items
            where import_id = p_import_id and user_id = v_uid and document_created and document_id is not null loop
    if not exists (
      select 1 from public.import_items o
      where o.document_id = it.document_id and o.user_id = v_uid and o.status in ('saved', 'updated')
    ) then
      perform public._si_delete_target(v_uid, 'trip_documents', it.document_id);
    end if;
  end loop;

  update public.import_items set status = 'reverted'
    where import_id = p_import_id and user_id = v_uid and status in ('needs_review', 'duplicate', 'failed');
  update public.smart_imports set status = 'reverted', reverted_at = now()
    where id = p_import_id and user_id = v_uid;
  return jsonb_build_object('status', 'reverted', 'removed', v_removed, 'restored', v_restored);
end $$;

-- Delete a stored original, only when nothing references it any more.
-- Returns the storage path (Phase 2 files) so the client can remove the object.
create or replace function public.smart_import_delete_source(p_source_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._si_uid(); v_src record;
begin
  select * into v_src from public.import_sources where id = p_source_id and user_id = v_uid for update;
  if not found then raise exception 'source_not_found' using errcode = '42501'; end if;
  if exists (select 1 from public.import_items where source_id = p_source_id and status in ('saved', 'updated', 'needs_review'))
     or exists (select 1 from public.trip_documents where import_source_id = p_source_id)
     or exists (select 1 from public.flights where import_source_id = p_source_id)
     or exists (select 1 from public.hotels where import_source_id = p_source_id)
     or exists (select 1 from public.restaurants where import_source_id = p_source_id)
     or exists (select 1 from public.events where import_source_id = p_source_id) then
    return jsonb_build_object('status', 'in_use');
  end if;
  delete from public.import_sources where id = p_source_id and user_id = v_uid;
  return jsonb_build_object('status', 'deleted', 'storage_bucket', v_src.storage_bucket, 'storage_path', v_src.storage_path);
end $$;

-- Lock down: helpers are internal, RPCs are for signed-in users only.
do $$
declare f text;
begin
  foreach f in array array[
    '_si_uid()', '_si_txt(jsonb, text, integer)', '_si_date(jsonb, text)', '_si_time(jsonb, text)',
    '_si_status(jsonb)', '_si_assert_trip(uuid, uuid)', '_si_target_updated_at(uuid, text, uuid)',
    '_si_target_row(uuid, text, uuid)', '_si_insert_booking(uuid, text, uuid, jsonb, uuid)',
    '_si_update_booking(uuid, text, uuid, jsonb)', '_si_delete_target(uuid, text, uuid)', '_si_restore_booking(uuid, text, uuid, jsonb)',
    '_si_ensure_document(uuid, uuid, uuid, text, text)',
    '_si_save_item(uuid, uuid, uuid, text, jsonb, text, boolean, text, text, boolean)',
    '_si_refresh_import(uuid, uuid)'
  ] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('revoke all on function public.%s from anon, authenticated', f);
  end loop;
  foreach f in array array[
    'smart_import_commit(jsonb)',
    'smart_import_save_item(uuid, uuid, text, jsonb, text, boolean, text, text, boolean)',
    'smart_import_apply_update(uuid, text, uuid, jsonb, text)',
    'smart_import_skip_item(uuid)',
    'smart_import_revert(uuid, boolean)',
    'smart_import_delete_source(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('revoke all on function public.%s from anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

------------------------------------------------------------
-- 5) Private storage bucket for original files (used from Phase 2)
------------------------------------------------------------
-- PRIVATE (public = false): files are only reachable through short-lived
-- signed URLs. The existing 'trip-documents' bucket is NOT touched.
-- Upload is allowed only into {auth.uid()}/... AND only for a path that a
-- pending import_sources row of the same user has reserved (quota is
-- checked when that row is created).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('smart-import-sources', 'smart-import-sources', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do nothing;

drop policy if exists "smart_import_sources_select_own" on storage.objects;
create policy "smart_import_sources_select_own" on storage.objects
  for select to authenticated
  using (bucket_id = 'smart-import-sources' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "smart_import_sources_insert_reserved" on storage.objects;
create policy "smart_import_sources_insert_reserved" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'smart-import-sources'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1 from public.import_sources s
      where s.user_id = auth.uid() and s.storage_bucket = 'smart-import-sources'
        and s.storage_path = name and s.upload_status = 'pending'
    )
  );

drop policy if exists "smart_import_sources_delete_own" on storage.objects;
create policy "smart_import_sources_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'smart-import-sources' and (storage.foldername(name))[1] = auth.uid()::text);
-- No UPDATE policy: originals are immutable.

------------------------------------------------------------
-- Rollback (ONLY before any real user data exists; otherwise prefer
-- `update smart_import_settings set enabled = false` to switch the feature off):
--   drop function public.smart_import_commit(jsonb) ... (and the others above);
--   drop table public.import_items, public.smart_import_source_links,
--              public.import_sources, public.smart_imports, public.smart_import_settings;
--   alter table public.<flights|hotels|restaurants|events> drop column <new columns>;
--   alter table public.trip_documents drop column storage_bucket, drop column import_source_id;
-- Restoring the old transport_type check would fail once 'ferry' rows exist.
------------------------------------------------------------
-- Done.
------------------------------------------------------------
