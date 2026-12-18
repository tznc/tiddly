-- Unlinking devices and rotating wiki keys.
--
-- `revoke_device` marks one of the caller's devices unlinked and deletes its
-- wraps. The caller's client then rotates the key of every wiki that device
-- could read: `rotate_wiki_key` stores a new key wrapped to exactly the live
-- devices of every member, and appends the previous key sealed under the new
-- one to `wiki_key_history`, with the last sync id before the new key took
-- over. Clients seal that sync id with the key (so the server cannot move
-- it) and refuse rows under an older key after it, so an unlinked device
-- cannot slip in changes later. Any member may rotate; the server sees only
-- ciphertext.

create table public.wiki_key_history (
  wiki_id uuid not null references public.wikis (id) on delete cascade,
  key_version int not null check (key_version > 1),
  rotated_at_sync_id bigint not null check (rotated_at_sync_id >= 0),
  prev_key_sealed bytea not null check (octet_length(prev_key_sealed) <= 1024),
  created_at timestamptz not null default now(),
  primary key (wiki_id, key_version)
);

alter table public.wiki_key_history enable row level security;
revoke insert, update, delete on public.wiki_key_history from anon, authenticated;

create policy "members read their wikis' key history" on public.wiki_key_history
  for select to authenticated using (
    public.has_sync_entitlement() and public.wiki_role(wiki_id) is not null
  );

create function public.revoke_device(p_device_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
begin
  select d.kind into v_kind from public.devices d
    where d.id = p_device_id and d.user_id = auth.uid() and d.revoked_at is null
    for update;
  if not found then
    raise exception 'not one of your linked devices' using errcode = '42501';
  end if;
  if v_kind = 'recovery' then
    raise exception 'the recovery device cannot be unlinked' using errcode = '22023';
  end if;
  update public.devices set revoked_at = now() where id = p_device_id;
  delete from public.wiki_device_keys k where k.device_id = p_device_id;
end;
$$;

-- Live devices of every member of a wiki.
create function public.wiki_live_device_ids(p_wiki_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(d.id order by d.id), '{}')
  from public.devices d
  join public.wiki_members m on m.user_id = d.user_id and m.wiki_id = p_wiki_id
  where d.revoked_at is null
$$;

create function public.rotate_wiki_key(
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
  perform public.require_sync_entitlement();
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

revoke execute on function public.revoke_device, public.wiki_live_device_ids,
  public.rotate_wiki_key from public, anon;
grant execute on function public.revoke_device, public.wiki_live_device_ids,
  public.rotate_wiki_key to authenticated;
