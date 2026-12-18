-- Free sync: an owner without a subscription syncs their own wikis, one
-- round per hour per user across all wikis and devices.
--
-- A client calls `sync_round_begin(wiki)` before it pulls or pushes. That
-- opens a short window on one wiki; reads of `changes`, pushes and asset
-- uploads need the window. Paid owners, and members of a paid owner's
-- wiki, need no round. Invited members, realtime and key rotation stay paid.

create table public.sync_free_plan (
  id boolean primary key default true check (id),
  round_interval interval not null,
  round_window interval not null,
  max_synced_wikis int not null,
  quota_bytes bigint not null
);
insert into public.sync_free_plan (round_interval, round_window, max_synced_wikis, quota_bytes)
  values (interval '1 hour', interval '10 minutes', 2, 10 * 1024 * 1024);
alter table public.sync_free_plan enable row level security;
create policy "signed-in users read the free plan" on public.sync_free_plan
  for select to authenticated using (true);
revoke insert, update, delete on public.sync_free_plan from anon, authenticated;

-- The caller's last round. One row per user: the rate-limit key is the user.
create table public.sync_rounds (
  user_id uuid primary key references auth.users (id) on delete cascade,
  wiki_id uuid references public.wikis (id) on delete set null,
  started_at timestamptz not null
);
alter table public.sync_rounds enable row level security;
create policy "users read their own round" on public.sync_rounds
  for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.sync_rounds from anon, authenticated;

-- True when the owner pays or the caller is the owner.
create function public.wiki_sync_allowed(p_wiki_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.wiki_owner_entitled(p_wiki_id) or exists (
    select 1 from public.wikis w
    join public.wiki_members m on m.wiki_id = w.id and m.user_id = auth.uid()
    where w.id = p_wiki_id and w.created_by = auth.uid()
  )
$$;

-- True when the owner pays or the caller's round on this wiki is open.
create function public.sync_round_open(p_wiki_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.wiki_owner_entitled(p_wiki_id) or exists (
    select 1 from public.sync_rounds r, public.sync_free_plan p
    where r.user_id = auth.uid() and r.wiki_id = p_wiki_id
      and r.started_at > now() - p.round_window
      and public.wiki_sync_allowed(p_wiki_id)
  )
$$;

-- The caller's open wiki and window, and when the next round may start.
create function public.sync_round_status()
returns table (open_wiki_id uuid, open_until timestamptz, next_round_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select
    case when r.started_at > now() - p.round_window then r.wiki_id end,
    case when r.started_at > now() - p.round_window then r.started_at + p.round_window end,
    greatest(now(), coalesce(r.started_at + p.round_interval, now()))
  from public.sync_free_plan p
  left join public.sync_rounds r on r.user_id = auth.uid()
$$;

-- Starts or continues a round. Returns when its window closes (null if the
-- owner pays); PT429 with the next allowed time in DETAIL otherwise.
create function public.sync_round_begin(p_wiki_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.sync_free_plan;
  v_round public.sync_rounds;
begin
  if public.wiki_role(p_wiki_id) is null then
    raise exception 'not a member of this wiki' using errcode = '42501';
  end if;
  if public.wiki_owner_entitled(p_wiki_id) then
    return null;
  end if;
  if not public.wiki_sync_allowed(p_wiki_id) then
    raise exception 'sync requires a paid subscription' using errcode = 'PT402';
  end if;

  select * into v_plan from public.sync_free_plan;
  insert into public.sync_rounds (user_id, wiki_id, started_at)
    values (auth.uid(), null, '-infinity')
    on conflict (user_id) do nothing;
  -- Row lock: serializes rounds per user across devices.
  select * into v_round from public.sync_rounds where user_id = auth.uid() for update;

  if v_round.wiki_id = p_wiki_id and v_round.started_at > now() - v_plan.round_window then
    return v_round.started_at + v_plan.round_window;
  end if;
  if v_round.started_at > now() - v_plan.round_interval then
    raise exception 'free sync allows one round per hour'
      using errcode = 'PT429',
            detail = to_char((v_round.started_at + v_plan.round_interval) at time zone 'UTC',
                             'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  end if;

  update public.sync_rounds set wiki_id = p_wiki_id, started_at = now()
    where user_id = auth.uid();
  return now() + v_plan.round_window;
end;
$$;

revoke execute on function public.wiki_sync_allowed, public.sync_round_open,
  public.sync_round_status, public.sync_round_begin from public, anon;
grant execute on function public.wiki_sync_allowed, public.sync_round_open,
  public.sync_round_status, public.sync_round_begin to authenticated;

-- A free owner keeps metadata access to their own wikis.
create or replace function public.wiki_access(p_wiki_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select public.wiki_role(p_wiki_id) where public.wiki_sync_allowed(p_wiki_id)
$$;

drop policy "members read changes" on public.changes;
create policy "members read changes" on public.changes
  for select to authenticated
  using (public.wiki_access(wiki_id) is not null and public.sync_round_open(wiki_id));

drop policy "members of paid wikis read wiki assets" on storage.objects;
create policy "members read wiki assets during a round"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'wiki-assets'
    and public.wiki_access(public.asset_wiki_id(name)) is not null
    and public.sync_round_open(public.asset_wiki_id(name))
  );

drop policy "writers of paid wikis upload wiki assets" on storage.objects;
create policy "writers upload wiki assets during a round"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'wiki-assets'
    and public.wiki_access(public.asset_wiki_id(name)) in ('owner', 'editor')
    and public.sync_round_open(public.asset_wiki_id(name))
  );

-- Realtime stays paid.
drop policy "members of paid wikis receive wiki broadcasts" on realtime.messages;
create policy "members of paid wikis receive wiki broadcasts"
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and exists (
      select 1
      from public.wiki_members m
      where m.user_id = (select auth.uid())
        and 'wiki:' || m.wiki_id::text = (select realtime.topic())
        and public.wiki_owner_entitled(m.wiki_id)
    )
  );

drop policy "members of paid wikis receive presence" on realtime.messages;
create policy "members of paid wikis receive presence"
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'presence'
    and exists (
      select 1
      from public.wiki_members m
      where m.user_id = (select auth.uid())
        and 'wiki:' || m.wiki_id::text = (select realtime.topic())
        and public.wiki_owner_entitled(m.wiki_id)
    )
  );

drop policy "members of paid wikis track presence" on realtime.messages;
create policy "members of paid wikis track presence"
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.messages.extension = 'presence'
    and exists (
      select 1
      from public.wiki_members m
      where m.user_id = (select auth.uid())
        and 'wiki:' || m.wiki_id::text = (select realtime.topic())
        and public.wiki_owner_entitled(m.wiki_id)
    )
  );

-- Same as before, plus the round check for free owners.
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

-- Same as before; a free owner may wrap keys and rotate their own wiki.
create or replace function public.add_device_wraps(
  p_wiki_id uuid,
  p_key_version int,
  p_device_ids uuid[],
  p_wrapped_keys bytea[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current int;
begin
  if public.wiki_role(p_wiki_id) is null then
    raise exception 'not a member of this wiki' using errcode = '42501';
  end if;
  if not public.wiki_sync_allowed(p_wiki_id) then
    raise exception 'sync requires a paid subscription' using errcode = 'PT402';
  end if;
  if coalesce(array_length(p_device_ids, 1), 0) <> coalesce(array_length(p_wrapped_keys, 1), 0) then
    raise exception 'devices and wrapped keys differ in length' using errcode = '22023';
  end if;
  -- Row lock: serializes with key rotation.
  select w.key_version into v_current from public.wikis w where w.id = p_wiki_id for update;
  if p_key_version <> v_current then
    raise exception 'stale key version' using errcode = '40001';
  end if;
  if exists (
    select 1 from unnest(p_device_ids) as u(id)
    where not exists (
      select 1 from public.devices d
      join public.wiki_members m on m.user_id = d.user_id and m.wiki_id = p_wiki_id
      where d.id = u.id and d.revoked_at is null
    )
  ) then
    raise exception 'device does not belong to a member of this wiki' using errcode = '42501';
  end if;
  insert into public.wiki_device_keys (wiki_id, device_id, key_version, wrapped_key)
    select p_wiki_id, d, p_key_version, k from unnest(p_device_ids, p_wrapped_keys) as t(d, k);
end;
$$;

create or replace function public.rotate_wiki_key(
  p_wiki_id uuid,
  p_key_version int,
  p_last_sync_id bigint,
  p_device_ids uuid[],
  p_wrapped_keys bytea[],
  p_prev_key_sealed bytea
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current int;
  v_last bigint;
begin
  if public.wiki_role(p_wiki_id) is null then
    raise exception 'not a member of this wiki' using errcode = '42501';
  end if;
  if not public.wiki_sync_allowed(p_wiki_id) then
    raise exception 'sync requires a paid subscription' using errcode = 'PT402';
  end if;
  if coalesce(array_length(p_device_ids, 1), 0) <> coalesce(array_length(p_wrapped_keys, 1), 0) then
    raise exception 'devices and wrapped keys differ in length' using errcode = '22023';
  end if;

  -- Row lock: serializes with pushes, wraps and other rotations.
  select w.key_version, w.last_sync_id into v_current, v_last
    from public.wikis w where w.id = p_wiki_id for update;
  if p_key_version <> v_current + 1 then
    raise exception 'stale key version' using errcode = '40001';
  end if;
  if p_last_sync_id is distinct from v_last then
    raise exception 'the wiki has changes this device has not seen' using errcode = '40001';
  end if;
  if coalesce((select array_agg(u order by u) from unnest(p_device_ids) u), '{}')
     is distinct from public.wiki_live_device_ids(p_wiki_id) then
    raise exception 'wrapped keys must cover exactly the live devices of every member' using errcode = '40001';
  end if;

  insert into public.wiki_device_keys (wiki_id, device_id, key_version, wrapped_key)
    select p_wiki_id, d, p_key_version, k from unnest(p_device_ids, p_wrapped_keys) as t(d, k);
  insert into public.wiki_key_history (wiki_id, key_version, rotated_at_sync_id, prev_key_sealed)
    values (p_wiki_id, p_key_version, v_last, p_prev_key_sealed);
  update public.wikis set key_version = p_key_version where id = p_wiki_id;
end;
$$;
