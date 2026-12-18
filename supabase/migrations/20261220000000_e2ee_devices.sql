-- Account identities and per-device keys.
--
-- - `account_identities`: each account's Ed25519 identity key. It signs
--   device certificates; it never decrypts. Set once.
-- - `devices`: each device's X25519, ML-KEM-768 and Ed25519 public keys and
--   its certificate signature from the identity key. The recovery backup is
--   a device of kind `recovery`, so the recovery key alone can still read
--   every wiki. Clients verify certificates; the server only stores them.
-- - `wiki_device_keys`: the wiki key wrapped to each device, per key
--   version.
--
-- Identity keys and device public keys are readable by any signed-in user,
-- so members can wrap wiki keys to each other's devices. The old per-user
-- objects stay until the client moves to devices.

create table public.account_identities (
  user_id uuid primary key references auth.users (id) on delete cascade,
  identity_key bytea not null check (octet_length(identity_key) = 32),
  created_at timestamptz not null default now()
);

create table public.devices (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('device', 'recovery')),
  x25519 bytea not null check (octet_length(x25519) = 32),
  kem bytea not null check (octet_length(kem) = 1184),
  signing bytea not null check (octet_length(signing) = 32),
  cert_sig bytea not null check (octet_length(cert_sig) = 64),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create index devices_user_idx on public.devices (user_id);
create unique index devices_one_recovery_idx on public.devices (user_id) where kind = 'recovery';

create table public.wiki_device_keys (
  wiki_id uuid not null references public.wikis (id) on delete cascade,
  device_id uuid not null references public.devices (id) on delete cascade,
  key_version int not null,
  wrapped_key bytea not null check (octet_length(wrapped_key) <= 2048),
  created_at timestamptz not null default now(),
  primary key (wiki_id, device_id, key_version)
);

alter table public.account_identities enable row level security;
alter table public.devices enable row level security;
alter table public.wiki_device_keys enable row level security;
revoke insert, update, delete on public.account_identities, public.devices, public.wiki_device_keys
  from anon, authenticated;

create policy "signed-in users read identity keys" on public.account_identities
  for select to authenticated using (true);
create policy "signed-in users read device keys" on public.devices
  for select to authenticated using (true);
create policy "users read wraps for their own devices" on public.wiki_device_keys
  for select to authenticated using (
    public.has_sync_entitlement() and public.wiki_role(wiki_id) is not null
    and exists (select 1 from public.devices d where d.id = device_id and d.user_id = auth.uid())
  );

-- Live devices of the caller, the recovery device included.
create function public.my_live_device_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(d.id order by d.id), '{}') from public.devices d
  where d.user_id = auth.uid() and d.revoked_at is null
$$;

-- Key setup on the first device: the identity key, the recovery device and
-- the backup of both secrets, in one transaction. A retry with the same
-- identity replaces the backup; another identity is refused.
create function public.publish_identity(
  p_identity_key bytea,
  p_recovery_id uuid,
  p_x25519 bytea,
  p_kem bytea,
  p_signing bytea,
  p_cert_sig bytea,
  p_backup bytea,
  p_kdf_params jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing bytea;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select i.identity_key into v_existing
    from public.account_identities i where i.user_id = auth.uid() for update;
  if v_existing is not null and v_existing <> p_identity_key then
    raise exception 'an identity is already set up for this account' using errcode = '23505';
  end if;
  if v_existing is null then
    insert into public.account_identities (user_id, identity_key) values (auth.uid(), p_identity_key);
  end if;
  -- The backup and the recovery device always match: a retried setup that
  -- brings a new backup replaces the recovery device (and its wraps).
  delete from public.devices d where d.user_id = auth.uid() and d.kind = 'recovery' and d.id <> p_recovery_id;
  insert into public.devices (id, user_id, kind, x25519, kem, signing, cert_sig)
    values (p_recovery_id, auth.uid(), 'recovery', p_x25519, p_kem, p_signing, p_cert_sig)
    on conflict (id) do nothing;
  insert into public.user_key_backups (user_id, ciphertext, kdf_params, updated_at)
    values (auth.uid(), p_backup, p_kdf_params, now())
    on conflict (user_id) do update
      set ciphertext = excluded.ciphertext, kdf_params = excluded.kdf_params,
          updated_at = excluded.updated_at;
end;
$$;

-- A device of the caller, certified by the caller's identity key.
create function public.register_device(
  p_id uuid,
  p_kind text,
  p_x25519 bytea,
  p_kem bytea,
  p_signing bytea,
  p_cert_sig bytea
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_kind is distinct from 'device' then
    raise exception 'only identity setup creates the recovery device' using errcode = '22023';
  end if;
  insert into public.devices (id, user_id, kind, x25519, kem, signing, cert_sig)
    values (p_id, auth.uid(), 'device', p_x25519, p_kem, p_signing, p_cert_sig)
    on conflict (id) do nothing;
  -- A retry with the same keys is harmless; anything else keeps its id.
  if not exists (
    select 1 from public.devices d
    where d.id = p_id and d.user_id = auth.uid() and d.x25519 = p_x25519 and d.kem = p_kem
      and d.signing = p_signing and d.cert_sig = p_cert_sig
  ) then
    raise exception 'this device id is taken' using errcode = '23505';
  end if;
end;
$$;

-- Creates a wiki owned by the caller with its first key wrapped to every
-- live device of the caller. Same subscription rule as `create_wiki`. The
-- client picks the wiki id, so even the first wraps are bound to it.
create function public.create_device_wiki(p_wiki_id uuid, p_device_ids uuid[], p_wrapped_keys bytea[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wiki_id uuid;
begin
  perform public.require_sync_entitlement();
  if (select array_agg(u order by u) from unnest(p_device_ids) u)
     is distinct from nullif(public.my_live_device_ids(), '{}') then
    raise exception 'wrapped keys must cover exactly your devices' using errcode = '40001';
  end if;
  if coalesce(array_length(p_device_ids, 1), 0) <> coalesce(array_length(p_wrapped_keys, 1), 0) then
    raise exception 'devices and wrapped keys differ in length' using errcode = '22023';
  end if;
  insert into public.wikis (id, created_by) values (p_wiki_id, auth.uid()) returning id into v_wiki_id;
  insert into public.wiki_members (wiki_id, user_id, role, key_version, wrapped_key)
    values (v_wiki_id, auth.uid(), 'owner', 1, '');
  insert into public.wiki_device_keys (wiki_id, device_id, key_version, wrapped_key)
    select v_wiki_id, d, 1, k from unnest(p_device_ids, p_wrapped_keys) as t(d, k);
  return v_wiki_id;
end;
$$;

-- Adds the current wiki key, wrapped by a device that holds it, for
-- devices of members that lack it (a newly linked device). Existing wraps
-- are never replaced.
create function public.add_device_wraps(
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
  perform public.require_sync_entitlement();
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

revoke execute on function public.my_live_device_ids, public.publish_identity,
  public.register_device, public.create_device_wiki, public.add_device_wraps
  from public, anon;
grant execute on function public.my_live_device_ids, public.publish_identity,
  public.register_device, public.create_device_wiki, public.add_device_wraps
  to authenticated;
