------------------------------------------------------------
-- Smart Import: quota hardening (follow-up to 2026_12_09)
------------------------------------------------------------
-- NON-DESTRUCTIVE and re-runnable. No table, column or row changes.
-- Requires 2026_12_08_smart_import.sql and 2026_12_09_smart_import_files.sql.
--
-- How Supabase Storage behaves (why the rules below look the way they do):
--   * The INSERT policy is checked when an upload STARTS, before the size is
--     known; the object row is written later by the Storage server itself.
--     So the policy can neither see nor cap the size (only the bucket's
--     file_size_limit does), and an upload that started while its
--     reservation was pending can still land after the row changed.
--   * A resumable (TUS) upload can stay open for up to 24 hours.
--   * remove() deletes only the rows the DELETE policy lets the caller see;
--     protected objects are silently skipped (no error, empty result).
--
-- Rules:
--   1. Usage (_si_usage) = extracted text + every object really in the
--      bucket (by folder, whether or not a row still points at it) + each
--      unfinished upload (pending or failed, no object yet) at the most it
--      can still receive (the bucket's per-file limit).
--   2. A new reservation is admitted only if usage + max(declared size,
--      per-file limit) fits, per user and app-wide.
--   3. Quota decisions run one at a time (transaction-scoped advisory lock)
--      in smart_import_reserve_file and smart_import_commit.
--   4. Unfinished-upload rows keep their charge for two days (longer than
--      any upload can stay open): cleanup waits two days of inactivity and
--      smart_import_delete_source refuses to drop them earlier.
--   5. Originals can be deleted through Storage only once their
--      import_sources row is gone (the app's delete and cleanup flows
--      already remove the row first).
--
-- smart_import_reserve_file / smart_import_commit / smart_import_delete_source
-- are the exact 12_09 bodies with only the lines above changed.
------------------------------------------------------------

-- The most one upload into the bucket can be. Without a bucket limit, fall
-- back to the whole per-user quota (the bucket must keep a limit).
create or replace function public._si_upload_cap()
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select b.file_size_limit from storage.buckets b where b.id = 'smart-import-sources'),
    (select st.max_bytes_per_user from public.smart_import_settings st where st.id)
  )
$$;

-- Bytes held, or still claimable, for a user (p_uid) or the app (p_uid null).
create or replace function public._si_usage(p_uid uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select
    coalesce((select sum(octet_length(s.raw_text)) from public.import_sources s
              where (p_uid is null or s.user_id = p_uid) and s.raw_text is not null), 0)
  + coalesce((select sum(coalesce((o.metadata->>'size')::bigint, 0)) from storage.objects o
              where o.bucket_id = 'smart-import-sources'
                and (p_uid is null or (storage.foldername(o.name))[1] = p_uid::text)), 0)
  + coalesce((select sum(greatest(coalesce(s.file_bytes, 0), public._si_upload_cap()))
              from public.import_sources s
              where (p_uid is null or s.user_id = p_uid) and s.storage_path is not null
                and s.upload_status in ('pending', 'failed')
                and not exists (select 1 from storage.objects o where o.bucket_id = s.storage_bucket and o.name = s.storage_path)), 0)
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
  v_used bigint; v_total bigint; v_path text; v_status text; v_charge bigint;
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
  -- One quota decision at a time (held until the request's transaction ends).
  perform pg_advisory_xact_lock(hashtext('smart_import_quota'));

  -- Abandoned reservations (never linked to an import, untouched for two
  -- days: longer than any upload, including a resumable one, can stay open):
  -- remove the rows and hand back their paths so the client deletes the objects.
  for v_src in
    delete from public.import_sources x
    where x.user_id = v_uid and x.storage_path is not null and x.updated_at < now() - interval '2 days'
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
      -- A retry adds nothing (an unfinished upload is already charged at the
      -- maximum), but never let it proceed while the quotas are already exceeded.
      if public._si_usage(v_uid) > s.max_bytes_per_user then raise exception 'user_quota_exceeded' using errcode = '53400'; end if;
      if public._si_usage(null) > s.max_total_bytes then raise exception 'app_quota_exceeded' using errcode = '53400'; end if;
    end if;
    return jsonb_build_object('source_id', v_src.id, 'storage_path', v_src.storage_path,
      'upload_status', v_status, 'existing', true, 'cleanup', v_cleanup);
  end if;

  if (select count(*) from public.import_sources where user_id = v_uid and created_at > now() - interval '1 day')
     >= s.max_imports_per_day then
    raise exception 'rate_limited' using errcode = '53400';
  end if;
  -- Admission is charged at the most this reservation can receive: the
  -- upload policy cannot see the size, only the bucket limit caps it.
  v_charge := greatest(v_size, public._si_upload_cap());
  v_used := public._si_usage(v_uid);
  v_total := public._si_usage(null);
  if v_used + v_charge > s.max_bytes_per_user then raise exception 'user_quota_exceeded' using errcode = '53400'; end if;
  if v_total + v_charge > s.max_total_bytes then raise exception 'app_quota_exceeded' using errcode = '53400'; end if;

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

  -- One quota decision at a time (held until the request's transaction ends).
  perform pg_advisory_xact_lock(hashtext('smart_import_quota'));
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
        v_used := public._si_usage(v_uid);
        v_total := public._si_usage(null);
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
        v_used := public._si_usage(v_uid);
        v_total := public._si_usage(null);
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

create or replace function public.smart_import_delete_source(p_source_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._si_uid(); v_src record;
begin
  select * into v_src from public.import_sources where id = p_source_id and user_id = v_uid for update;
  if not found then raise exception 'source_not_found' using errcode = '42501'; end if;
  -- An unfinished upload may still land (Storage checks the policy when the
  -- upload starts): keep its row, and so its quota charge, until cleanup.
  if v_src.storage_path is not null and v_src.upload_status <> 'uploaded'
     and v_src.updated_at > now() - interval '2 days' then
    return jsonb_build_object('status', 'in_use');
  end if;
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

drop policy if exists "smart_import_sources_delete_own" on storage.objects;
create policy "smart_import_sources_delete_own" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'smart-import-sources'
    and (storage.foldername(objects.name))[1] = auth.uid()::text
    and not exists (
      select 1 from public.import_sources s
      where s.storage_bucket = 'smart-import-sources' and s.storage_path = objects.name
    )
  );

do $$
declare f text;
begin
  foreach f in array array['_si_upload_cap()', '_si_usage(uuid)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('revoke all on function public.%s from anon, authenticated', f);
  end loop;
  foreach f in array array['smart_import_reserve_file(jsonb)', 'smart_import_commit(jsonb)', 'smart_import_delete_source(uuid)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('revoke all on function public.%s from anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

------------------------------------------------------------
-- Rollback: re-run the smart_import_reserve_file / smart_import_commit /
-- smart_import_delete_source definitions from 2026_12_09_smart_import_files.sql
-- and the "smart_import_sources_delete_own" policy from 2026_12_08_smart_import.sql,
-- then: drop function public._si_usage(uuid), public._si_upload_cap();
------------------------------------------------------------
