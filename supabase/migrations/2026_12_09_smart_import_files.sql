------------------------------------------------------------
-- Smart Import Phase 2: original PDF / image files
------------------------------------------------------------
-- NON-DESTRUCTIVE and re-runnable:
--   * two nullable columns on import_sources (file_bytes, extraction),
--   * two new RPCs (reserve a file upload, confirm it),
--   * smart_import_commit / smart_import_delete_source replaced
--     (create or replace) to accept file sources and to keep a file while
--     any import history still links to it.
-- Requires 2026_12_08_smart_import.sql (tables, private bucket, policies).
--
-- Flow (all text extraction / OCR happens in the browser):
--   1. smart_import_reserve_file  → quota + type/size checks, reserves
--      {uid}/{sha256}.{ext} in the PRIVATE bucket (or reuses the stored copy).
--   2. client uploads to that exact path (storage policy allows only a
--      reserved, pending path inside the user's own folder).
--   3. smart_import_finish_upload → verifies the stored object's size and
--      type against the reservation.
--   4. smart_import_commit with the source {kind: pdf|image, sha256, raw_text}.
------------------------------------------------------------

alter table public.import_sources add column if not exists file_bytes bigint check (file_bytes is null or file_bytes > 0);
-- How the text was obtained: {method: pdf_text|ocr|mixed, pages, ocrConfidence}.
alter table public.import_sources add column if not exists extraction jsonb;

create or replace function public._si_file_ext(p_mime text)
returns text language sql immutable set search_path = '' as $$
  select case p_mime
    when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
    when 'image/webp' then 'webp' when 'image/heic' then 'heic' when 'image/heif' then 'heif' end
$$;

-- A display name: no control characters, no path, length-capped.
create or replace function public._si_safe_name(p_name text)
returns text language sql immutable set search_path = '' as $$
  select left(nullif(btrim(regexp_replace(regexp_replace(coalesce(p_name, ''), '^.*[\\/]', ''), '[[:cntrl:]<>:"|?*]', '', 'g')), ''), 120)
$$;

-- Is the reserved object really in storage, with the reserved size and type?
create or replace function public._si_object_ok(p_bucket text, p_path text, p_bytes bigint, p_mime text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from storage.objects o
    where o.bucket_id = p_bucket and o.name = p_path
      and coalesce((o.metadata->>'size')::bigint, -1) = p_bytes
      and coalesce(o.metadata->>'mimetype', '') = p_mime
  )
$$;

create or replace function public.smart_import_reserve_file(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public._si_uid();
  s public.smart_import_settings;
  v_kind text := p->>'kind';
  v_mime text := p->>'mime_type';
  v_size bigint;
  v_sha text := lower(coalesce(p->>'sha256', ''));
  v_src public.import_sources;
  v_used bigint; v_total bigint; v_path text; v_status text;
  v_cleanup jsonb := '[]'::jsonb;
begin
  select * into s from public.smart_import_settings where id;
  if s is null or not s.enabled then raise exception 'smart_import_disabled' using errcode = '42501'; end if;
  if v_kind not in ('pdf', 'image') then raise exception 'unsupported_source_kind' using errcode = '22023'; end if;
  if public._si_file_ext(v_mime) is null or (v_kind = 'pdf') <> (v_mime = 'application/pdf') then
    raise exception 'unsupported_file_type' using errcode = '22023';
  end if;
  begin v_size := (p->>'byte_size')::bigint; exception when others then v_size := null; end;
  if v_size is null or v_size <= 0 then raise exception 'invalid_file' using errcode = '22023'; end if;
  if v_size > s.max_file_bytes then raise exception 'file_too_large' using errcode = '54000'; end if;
  if v_sha !~ '^[0-9a-f]{64}$' then raise exception 'invalid_sha256' using errcode = '22023'; end if;

  -- Abandoned reservations (never linked to an import, older than a day):
  -- remove the rows and hand back their paths so the client deletes the objects.
  for v_src in
    delete from public.import_sources x
    where x.user_id = v_uid and x.storage_path is not null and x.created_at < now() - interval '1 day'
      and not exists (select 1 from public.smart_import_source_links l where l.source_id = x.id)
      and not exists (select 1 from public.import_items i where i.source_id = x.id)
      and not exists (select 1 from public.trip_documents d where d.import_source_id = x.id)
    returning *
  loop
    v_cleanup := v_cleanup || to_jsonb(v_src.storage_path);
  end loop;

  -- The same file again: one stored copy per user.
  select * into v_src from public.import_sources where user_id = v_uid and sha256 = v_sha for update;
  if found then
    if v_src.storage_path is null then raise exception 'source_conflict' using errcode = '22023'; end if;
    v_status := v_src.upload_status;
    if v_status <> 'uploaded' then
      v_status := case when public._si_object_ok(v_src.storage_bucket, v_src.storage_path, v_src.file_bytes, v_src.mime_type)
                       then 'uploaded' else 'pending' end;
      update public.import_sources set upload_status = v_status, updated_at = now() where id = v_src.id;
    end if;
    return jsonb_build_object('source_id', v_src.id, 'storage_path', v_src.storage_path,
      'upload_status', v_status, 'existing', true, 'cleanup', v_cleanup);
  end if;

  if (select count(*) from public.import_sources where user_id = v_uid and created_at > now() - interval '1 day')
     >= s.max_imports_per_day then
    raise exception 'rate_limited' using errcode = '53400';
  end if;
  select coalesce(sum(byte_size), 0) into v_used from public.import_sources where user_id = v_uid;
  select coalesce(sum(byte_size), 0) into v_total from public.import_sources;
  if v_used + v_size > s.max_bytes_per_user then raise exception 'user_quota_exceeded' using errcode = '53400'; end if;
  if v_total + v_size > s.max_total_bytes then raise exception 'app_quota_exceeded' using errcode = '53400'; end if;

  -- The path never contains the user's file name.
  v_path := v_uid::text || '/' || v_sha || '.' || public._si_file_ext(v_mime);
  insert into public.import_sources (user_id, kind, description, mime_type, byte_size, file_bytes, sha256,
                                     storage_bucket, storage_path, upload_status)
  values (v_uid, v_kind, coalesce(public._si_safe_name(p->>'description'), case v_kind when 'pdf' then 'PDF' else 'תמונה' end),
          v_mime, v_size, v_size, v_sha, 'smart-import-sources', v_path, 'pending')
  returning * into v_src;
  return jsonb_build_object('source_id', v_src.id, 'storage_path', v_path,
    'upload_status', 'pending', 'existing', false, 'cleanup', v_cleanup);
end $$;

create or replace function public.smart_import_finish_upload(p_source_id uuid, p_ok boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._si_uid(); v_src public.import_sources; v_status text;
begin
  select * into v_src from public.import_sources where id = p_source_id and user_id = v_uid for update;
  if not found then raise exception 'source_not_found' using errcode = '42501'; end if;
  if v_src.storage_path is null then raise exception 'not_a_file' using errcode = '22023'; end if;
  if v_src.upload_status = 'uploaded' then return 'uploaded'; end if;
  v_status := case when coalesce(p_ok, false)
      and public._si_object_ok(v_src.storage_bucket, v_src.storage_path, v_src.file_bytes, v_src.mime_type)
    then 'uploaded' else 'failed' end;
  update public.import_sources set upload_status = v_status, updated_at = now() where id = p_source_id;
  return v_status;
end $$;

-- Same as 2026_12_08 except the sources loop: file sources must have been
-- reserved by this user; their extracted text is stored (once) with them.
create or replace function public.smart_import_commit(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public._si_uid();
  s public.smart_import_settings;
  v_import uuid; v_req uuid; v_pref uuid;
  v_src jsonb; v_item jsonb; v_src_id uuid; v_item_id uuid; v_trip uuid;
  v_refs jsonb := '{}'::jsonb; v_bytes bigint; v_used bigint; v_total bigint;
  v_result text; v_results jsonb := '[]'::jsonb;
  v_kind text; v_file public.import_sources; v_extraction jsonb;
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

  for v_src in select * from jsonb_array_elements(coalesce(p->'sources', '[]'::jsonb)) loop
    v_kind := coalesce(v_src->>'kind', 'text');
    if v_kind not in ('text', 'pdf', 'image') then
      raise exception 'unsupported_source_kind' using errcode = '22023';
    end if;
    if length(coalesce(v_src->>'raw_text', '')) > s.max_text_chars then
      raise exception 'text_too_long' using errcode = '54000';
    end if;

    if v_kind in ('pdf', 'image') then
      select * into v_file from public.import_sources
        where user_id = v_uid and sha256 = lower(v_src->>'sha256') and kind = v_kind and storage_path is not null
        for update;
      if not found then raise exception 'source_not_reserved' using errcode = '22023'; end if;
      v_src_id := v_file.id;
      if v_file.raw_text is null and nullif(v_src->>'raw_text', '') is not null then
        v_bytes := octet_length(v_src->>'raw_text');
        select coalesce(sum(byte_size), 0) into v_used from public.import_sources where user_id = v_uid;
        select coalesce(sum(byte_size), 0) into v_total from public.import_sources;
        if v_used + v_bytes > s.max_bytes_per_user then raise exception 'user_quota_exceeded' using errcode = '53400'; end if;
        if v_total + v_bytes > s.max_total_bytes then raise exception 'app_quota_exceeded' using errcode = '53400'; end if;
        v_extraction := case when jsonb_typeof(v_src->'extraction') = 'object' and length((v_src->'extraction')::text) <= 2000
                             then v_src->'extraction' end;
        update public.import_sources
          set raw_text = v_src->>'raw_text', byte_size = coalesce(file_bytes, byte_size) + v_bytes,
              extraction = v_extraction, updated_at = now()
          where id = v_src_id;
      end if;
    else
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

-- A stored original is deleted only when nothing needs it: no booking, no
-- Documents row, no pending review and no import (other than undone ones)
-- whose history still shows it. Returns the storage path so the client
-- removes the object.
create or replace function public.smart_import_delete_source(p_source_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._si_uid(); v_src record;
begin
  select * into v_src from public.import_sources where id = p_source_id and user_id = v_uid for update;
  if not found then raise exception 'source_not_found' using errcode = '42501'; end if;
  if exists (select 1 from public.import_items where source_id = p_source_id and status in ('saved', 'updated', 'needs_review'))
     or exists (select 1 from public.smart_import_source_links l join public.smart_imports i on i.id = l.import_id
                where l.source_id = p_source_id and i.status <> 'reverted')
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

do $$
declare f text;
begin
  foreach f in array array['_si_file_ext(text)', '_si_safe_name(text)', '_si_object_ok(text, text, bigint, text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('revoke all on function public.%s from anon, authenticated', f);
  end loop;
  foreach f in array array[
    'smart_import_reserve_file(jsonb)', 'smart_import_finish_upload(uuid, boolean)',
    'smart_import_commit(jsonb)', 'smart_import_delete_source(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('revoke all on function public.%s from anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

------------------------------------------------------------
-- Rollback (functions only; the two columns are harmless when unused):
--   re-run the smart_import_commit / smart_import_delete_source definitions
--   from 2026_12_08_smart_import.sql, then
--   drop function public.smart_import_reserve_file(jsonb), public.smart_import_finish_upload(uuid, boolean),
--                 public._si_object_ok(text, text, bigint, text), public._si_safe_name(text), public._si_file_ext(text);
------------------------------------------------------------
