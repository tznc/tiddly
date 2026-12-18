-- Free sync limits: at most `max_synced_wikis` owned wikis and `quota_bytes`
-- of encrypted changes and assets across them (see `sync_free_plan`). Paid
-- owners are unlimited.

-- Encrypted bytes the user's owned wikis hold: change payloads and assets.
create function public.sync_used_bytes(p_user uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce((select sum(octet_length(c.payload)) from public.changes c
      join public.wikis w on w.id = c.wiki_id where w.created_by = p_user), 0)::bigint
    + coalesce((select sum(coalesce((o.metadata ->> 'size')::bigint, 0)) from storage.objects o
      join public.wikis w on w.id = public.asset_wiki_id(o.name)
      where o.bucket_id = 'wiki-assets' and w.created_by = p_user), 0)::bigint
$$;
revoke execute on function public.sync_used_bytes from public, anon, authenticated;

-- The caller's plan, owned wiki count and usage against the free limits.
create function public.sync_plan_usage()
returns table (paid boolean, synced_wikis int, max_synced_wikis int, used_bytes bigint, quota_bytes bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_sync_entitlement(),
    (select count(*)::int from public.wikis where created_by = auth.uid()),
    p.max_synced_wikis, public.sync_used_bytes(auth.uid()), p.quota_bytes
  from public.sync_free_plan p
$$;
revoke execute on function public.sync_plan_usage from public, anon;
grant execute on function public.sync_plan_usage to authenticated;

-- True when the wiki's owner pays or is still under the free quota.
create function public.sync_quota_left(p_wiki_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.wiki_owner_entitled(p_wiki_id) or exists (
    select 1 from public.wikis w, public.sync_free_plan p
    where w.id = p_wiki_id and public.sync_used_bytes(w.created_by) < p.quota_bytes
  )
$$;
revoke execute on function public.sync_quota_left from public, anon;
grant execute on function public.sync_quota_left to authenticated;

drop policy "writers upload wiki assets during a round" on storage.objects;
create policy "writers upload wiki assets during a round"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'wiki-assets'
    and public.wiki_access(public.asset_wiki_id(name)) in ('owner', 'editor')
    and public.sync_round_open(public.asset_wiki_id(name))
    and public.sync_quota_left(public.asset_wiki_id(name))
  );

-- Same as before, except that a free user may own `max_synced_wikis` wikis.
create or replace function public.create_device_wiki(p_wiki_id uuid, p_device_ids uuid[], p_wrapped_keys bytea[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wiki_id uuid;
  v_max int := (select max_synced_wikis from public.sync_free_plan);
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if not public.has_sync_entitlement() then
    -- Serializes creates per user, so two devices cannot both take the last slot.
    perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
    if (select count(*) from public.wikis where created_by = auth.uid()) >= v_max then
      raise exception 'free plan allows % synced wikis', v_max
        using errcode = 'PT402', hint = 'wiki_limit';
    end if;
  end if;
  if (select array_agg(u order by u) from unnest(p_device_ids) u)
     is distinct from nullif(public.my_live_device_ids(), '{}') then
    raise exception 'wrapped keys must cover exactly your devices' using errcode = '40001';
  end if;
  if coalesce(array_length(p_device_ids, 1), 0) <> coalesce(array_length(p_wrapped_keys, 1), 0) then
    raise exception 'devices and wrapped keys differ in length' using errcode = '22023';
  end if;
  insert into public.wikis (id, created_by) values (p_wiki_id, auth.uid()) returning id into v_wiki_id;
  insert into public.wiki_members (wiki_id, user_id, role) values (v_wiki_id, auth.uid(), 'owner');
  insert into public.wiki_device_keys (wiki_id, device_id, key_version, wrapped_key)
    select v_wiki_id, d, 1, k from unnest(p_device_ids, p_wrapped_keys) as t(d, k);
  return v_wiki_id;
end;
$$;

-- Same as before, plus the free quota.
create or replace function public.push_changes(
  p_wiki_id uuid,
  p_device_id uuid,
  p_key_version int,
  p_tiddler_keys bytea[],
  p_payloads bytea[]
)
returns table (first_sync_id bigint, last_sync_id bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int := coalesce(array_length(p_payloads, 1), 0);
  v_current_version int;
  v_last bigint;
  v_owner uuid;
begin
  if public.wiki_role(p_wiki_id) is not null and not public.wiki_sync_allowed(p_wiki_id) then
    raise exception 'sync requires a paid subscription' using errcode = 'PT402';
  end if;
  if coalesce(public.wiki_access(p_wiki_id), '') not in ('owner', 'editor') then
    raise exception 'not allowed to write to this wiki' using errcode = '42501';
  end if;
  if not public.sync_round_open(p_wiki_id) then
    raise exception 'no open sync round for this wiki' using errcode = 'PT429';
  end if;
  if coalesce(array_length(p_tiddler_keys, 1), 0) <> v_count then
    raise exception 'tiddler_keys and payloads differ in length' using errcode = '22023';
  end if;
  if v_count > 500 then
    raise exception 'too many changes in one push' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_payloads) p where octet_length(p) > 10 * 1024 * 1024) then
    raise exception 'change payload is too large' using errcode = '22023';
  end if;

  -- Row lock: serializes pushes per wiki, so sync ids commit in order.
  select w.key_version into v_current_version
    from public.wikis w where w.id = p_wiki_id for update;
  if p_key_version <> v_current_version then
    raise exception 'stale key version' using errcode = '40001';
  end if;
  if not public.wiki_owner_entitled(p_wiki_id) then
    select w.created_by into v_owner from public.wikis w where w.id = p_wiki_id;
    -- Serializes pushes across the owner's wikis, so they cannot overshoot.
    perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 1));
    if public.sync_used_bytes(v_owner)
       + coalesce((select sum(octet_length(p)) from unnest(p_payloads) p), 0)
       > (select quota_bytes from public.sync_free_plan) then
      raise exception 'free sync storage is full' using errcode = 'PT413', hint = 'quota';
    end if;
  end if;
  if v_count = 0 then
    return;
  end if;

  update public.wikis w set last_sync_id = w.last_sync_id + v_count
    where w.id = p_wiki_id returning w.last_sync_id into v_last;

  insert into public.changes
    (wiki_id, sync_id, tiddler_key, device_id, author_id, key_version, payload)
  select p_wiki_id, v_last - v_count + i, k, p_device_id, auth.uid(), p_key_version, p
  from unnest(p_tiddler_keys, p_payloads) with ordinality as t(k, p, i);

  first_sync_id := v_last - v_count + 1;
  last_sync_id := v_last;
  return next;
end;
$$;
