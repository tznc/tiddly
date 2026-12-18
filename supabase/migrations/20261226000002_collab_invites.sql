-- Invites to a shared wiki.
--
-- 1. The owner invites an email address with a role (`invite_wiki_member`).
-- 2. The account that has confirmed that address accepts
--    (`accept_wiki_invite`). It must have set up its identity.
-- 3. The owner's device checks the invitee's certified devices, wraps the
--    wiki key to each and calls `add_wiki_member`, which consumes the
--    invite. The server never sees the wiki key. The owner names the key
--    version it wrapped, so a key wrapped before a concurrent rotation is
--    refused rather than mislabelled.
--
-- Only a paying owner invites. A wiki holds at most `wiki_member_limit()`
-- invited people, counting members and open invites.

create table public.wiki_invites (
  id uuid primary key default gen_random_uuid(),
  wiki_id uuid not null references public.wikis (id) on delete cascade,
  invited_by uuid not null references auth.users (id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email like '_%@_%'),
  role text not null check (role in ('editor', 'viewer')),
  accepted_by uuid references auth.users (id) on delete cascade,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (wiki_id, email)
);

create index wiki_invites_email_idx on public.wiki_invites (email);

alter table public.wiki_invites enable row level security;
revoke insert, update, delete on public.wiki_invites from anon, authenticated;

create policy "owners read their wikis' invites" on public.wiki_invites
  for select to authenticated using (public.wiki_access(wiki_id) = 'owner');

-- Invited people beyond the owner, per wiki.
create function public.wiki_member_limit()
returns int
language sql
immutable
set search_path = ''
as $$ select 10 $$;

-- The caller's email address, lowercased, once it is confirmed; else null.
-- An unconfirmed sign-up must not claim an invite sent to that address.
create function public.my_confirmed_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select lower(u.email) from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null
$$;

create function public.invite_wiki_member(p_wiki_id uuid, p_email text, p_role text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
  v_id uuid;
begin
  if public.wiki_role(p_wiki_id) is distinct from 'owner' then
    raise exception 'only owners can invite' using errcode = '42501';
  end if;
  if not public.wiki_owner_entitled(p_wiki_id) then
    raise exception 'sharing requires a paid subscription' using errcode = 'PT402';
  end if;
  if p_role is null or p_role not in ('editor', 'viewer') then
    raise exception 'role must be editor or viewer' using errcode = '22023';
  end if;
  if v_email = public.my_confirmed_email() then
    raise exception 'you cannot invite yourself' using errcode = '22023';
  end if;

  -- Row lock: serializes invites per wiki, so the limit holds under races.
  perform 1 from public.wikis w where w.id = p_wiki_id for update;
  if (select count(*) from public.wiki_members m
        where m.wiki_id = p_wiki_id and m.role <> 'owner')
     + (select count(*) from public.wiki_invites i where i.wiki_id = p_wiki_id)
     >= public.wiki_member_limit() then
    raise exception 'this wiki has reached its member limit' using errcode = 'PT403';
  end if;

  insert into public.wiki_invites (wiki_id, invited_by, email, role)
    values (p_wiki_id, auth.uid(), v_email, p_role)
    returning id into v_id;
  return v_id;
end;
$$;

-- Open invites addressed to the caller's confirmed email.
create function public.my_wiki_invites()
returns table (
  id uuid,
  wiki_id uuid,
  role text,
  invited_by_email text,
  accepted boolean,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, i.wiki_id, i.role, lower(u.email), i.accepted_by is not null, i.created_at
  from public.wiki_invites i
  join auth.users u on u.id = i.invited_by
  where i.email = public.my_confirmed_email()
  order by i.created_at
$$;

create function public.accept_wiki_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.wiki_invites i
    where i.id = p_invite_id and i.email = public.my_confirmed_email()
  ) then
    raise exception 'this invite is for another address' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.wiki_invites i
    where i.id = p_invite_id and i.accepted_by is distinct from auth.uid() and i.accepted_by is not null
  ) then
    raise exception 'this invite was accepted by another account' using errcode = '42501';
  end if;
  if not exists (select 1 from public.account_identities i where i.user_id = auth.uid()) then
    raise exception 'set up sync keys before accepting' using errcode = '55000';
  end if;
  update public.wiki_invites
    set accepted_by = auth.uid(), accepted_at = coalesce(accepted_at, now())
    where id = p_invite_id;
end;
$$;

-- The owner cancels, or the invitee declines.
create function public.cancel_wiki_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.wiki_invites i
  where i.id = p_invite_id
    and (public.wiki_role(i.wiki_id) = 'owner' or i.email = public.my_confirmed_email());
  if not found then
    raise exception 'no such invite' using errcode = '42501';
  end if;
end;
$$;

-- Wiki keys are wrapped per device now (see the e2ee_devices migration).
alter table public.wiki_members drop column wrapped_key, drop column key_version;

create or replace function public.create_device_wiki(p_wiki_id uuid, p_device_ids uuid[], p_wrapped_keys bytea[])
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
  insert into public.wiki_members (wiki_id, user_id, role) values (v_wiki_id, auth.uid(), 'owner');
  insert into public.wiki_device_keys (wiki_id, device_id, key_version, wrapped_key)
    select v_wiki_id, d, 1, k from unnest(p_device_ids, p_wrapped_keys) as t(d, k);
  return v_wiki_id;
end;
$$;

-- Adds a member who accepted an invite, with the wiki key of version
-- `p_key_version` wrapped to each of their live devices, and consumes the
-- invite.
drop function public.add_wiki_member(uuid, uuid, text, bytea);
create function public.add_wiki_member(
  p_wiki_id uuid,
  p_user_id uuid,
  p_role text,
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
  v_invite public.wiki_invites;
  v_current int;
begin
  if public.wiki_role(p_wiki_id) is distinct from 'owner' then
    raise exception 'only owners can add members' using errcode = '42501';
  end if;
  if not public.wiki_owner_entitled(p_wiki_id) then
    raise exception 'sharing requires a paid subscription' using errcode = 'PT402';
  end if;
  -- Row lock: serializes with key rotation.
  select w.key_version into v_current from public.wikis w where w.id = p_wiki_id for update;
  select * into v_invite from public.wiki_invites i
    where i.wiki_id = p_wiki_id and i.accepted_by = p_user_id
    for update;
  if not found then
    raise exception 'the user has not accepted an invite to this wiki' using errcode = '42501';
  end if;
  if p_role is distinct from v_invite.role then
    raise exception 'role does not match the invite' using errcode = '22023';
  end if;
  if p_key_version is distinct from v_current then
    raise exception 'stale key version' using errcode = '40001';
  end if;
  if coalesce(array_length(p_device_ids, 1), 0) <> coalesce(array_length(p_wrapped_keys, 1), 0) then
    raise exception 'devices and wrapped keys differ in length' using errcode = '22023';
  end if;
  if coalesce((select array_agg(u order by u) from unnest(p_device_ids) u), '{}')
     is distinct from coalesce((select array_agg(d.id order by d.id) from public.devices d
                                where d.user_id = p_user_id and d.revoked_at is null), '{}') then
    raise exception 'wrapped keys must cover exactly the invitee''s devices' using errcode = '40001';
  end if;
  insert into public.wiki_members (wiki_id, user_id, role) values (p_wiki_id, p_user_id, v_invite.role);
  insert into public.wiki_device_keys (wiki_id, device_id, key_version, wrapped_key)
    select p_wiki_id, d, v_current, k from unnest(p_device_ids, p_wrapped_keys) as t(d, k);
  delete from public.wiki_invites where id = v_invite.id;
end;
$$;

revoke execute on function public.wiki_member_limit, public.my_confirmed_email,
  public.invite_wiki_member, public.my_wiki_invites, public.accept_wiki_invite,
  public.cancel_wiki_invite, public.add_wiki_member from public, anon;
grant execute on function public.wiki_member_limit, public.my_confirmed_email,
  public.invite_wiki_member, public.my_wiki_invites, public.accept_wiki_invite,
  public.cancel_wiki_invite, public.add_wiki_member to authenticated;
