-- Signed member lists, wiki keys and invites, so the server cannot choose a
-- key or add a hidden member.
--
-- Clients sign with the account's identity key and verify; the server only
-- stores. Each signed RPC runs the existing RPC and stores the signature in
-- the same transaction. Deferred triggers stop an older app from leaving a
-- signed wiki unsigned. `signed_by` has no foreign key: a signature must
-- outlive a deleted account.

create table public.wiki_member_lists (
  wiki_id uuid primary key references public.wikis (id) on delete cascade,
  version int not null check (version > 0),
  signed_by uuid not null,
  members bytea not null check (octet_length(members) <= 4096),
  signature bytea not null check (octet_length(signature) = 64),
  updated_at timestamptz not null default now()
);

create table public.wiki_key_signatures (
  wiki_id uuid not null references public.wikis (id) on delete cascade,
  key_version int not null check (key_version > 0),
  signed_by uuid not null,
  signature bytea not null check (octet_length(signature) = 64),
  primary key (wiki_id, key_version)
);

-- The nonce makes each invite's signature unique. Clients add only an invite
-- that the owner's current member list still names.
alter table public.wiki_invites
  add column nonce bytea check (octet_length(nonce) = 16),
  add column signature bytea check (octet_length(signature) = 64),
  add check ((nonce is null) = (signature is null));

alter table public.wiki_member_lists enable row level security;
alter table public.wiki_key_signatures enable row level security;
revoke insert, update, delete, truncate on public.wiki_member_lists, public.wiki_key_signatures
  from anon, authenticated;

create policy "members read their wikis' member list" on public.wiki_member_lists
  for select to authenticated using (public.wiki_access(wiki_id) is not null);
create policy "members read their wikis' key signatures" on public.wiki_key_signatures
  for select to authenticated using (public.wiki_access(wiki_id) is not null);

-- The owner publishes the next version of the member list.
create function public.sign_wiki_members(p_wiki_id uuid, p_list_version int, p_members bytea, p_signature bytea)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.wiki_role(p_wiki_id) is distinct from 'owner' then
    raise exception 'only owners can sign the member list' using errcode = '42501';
  end if;
  -- Row lock: one writer at a time checks the version.
  perform 1 from public.wikis w where w.id = p_wiki_id for update;
  if p_list_version is distinct from
     coalesce((select l.version from public.wiki_member_lists l where l.wiki_id = p_wiki_id), 0) + 1 then
    raise exception 'stale member list' using errcode = '40001';
  end if;
  insert into public.wiki_member_lists (wiki_id, version, signed_by, members, signature)
    values (p_wiki_id, p_list_version, auth.uid(), p_members, p_signature)
    on conflict (wiki_id) do update
      set version = excluded.version, signed_by = excluded.signed_by, members = excluded.members,
          signature = excluded.signature, updated_at = now();
end;
$$;

create function public.create_signed_wiki(
  p_wiki_id uuid,
  p_device_ids uuid[],
  p_wrapped_keys bytea[],
  p_key_signature bytea,
  p_members bytea,
  p_list_signature bytea
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.create_device_wiki(p_wiki_id, p_device_ids, p_wrapped_keys);
  insert into public.wiki_key_signatures (wiki_id, key_version, signed_by, signature)
    values (p_wiki_id, 1, auth.uid(), p_key_signature);
  perform public.sign_wiki_members(p_wiki_id, 1, p_members, p_list_signature);
  return p_wiki_id;
end;
$$;

create function public.rotate_signed_wiki_key(
  p_wiki_id uuid,
  p_key_version int,
  p_last_sync_id bigint,
  p_device_ids uuid[],
  p_wrapped_keys bytea[],
  p_prev_key_sealed bytea,
  p_key_signature bytea
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.rotate_wiki_key(p_wiki_id, p_key_version, p_last_sync_id, p_device_ids, p_wrapped_keys, p_prev_key_sealed);
  insert into public.wiki_key_signatures (wiki_id, key_version, signed_by, signature)
    values (p_wiki_id, p_key_version, auth.uid(), p_key_signature);
end;
$$;

create function public.add_signed_wiki_member(
  p_wiki_id uuid,
  p_user_id uuid,
  p_role text,
  p_key_version int,
  p_device_ids uuid[],
  p_wrapped_keys bytea[],
  p_list_version int,
  p_members bytea,
  p_list_signature bytea
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.add_wiki_member(p_wiki_id, p_user_id, p_role, p_key_version, p_device_ids, p_wrapped_keys);
  perform public.sign_wiki_members(p_wiki_id, p_list_version, p_members, p_list_signature);
end;
$$;

create function public.remove_signed_wiki_member(
  p_wiki_id uuid,
  p_user_id uuid,
  p_key_version int,
  p_last_sync_id bigint,
  p_device_ids uuid[],
  p_wrapped_keys bytea[],
  p_prev_key_sealed bytea,
  p_key_signature bytea,
  p_list_version int,
  p_members bytea,
  p_list_signature bytea
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.remove_wiki_member(p_wiki_id, p_user_id, p_key_version, p_last_sync_id, p_device_ids,
    p_wrapped_keys, p_prev_key_sealed);
  insert into public.wiki_key_signatures (wiki_id, key_version, signed_by, signature)
    values (p_wiki_id, p_key_version, auth.uid(), p_key_signature);
  perform public.sign_wiki_members(p_wiki_id, p_list_version, p_members, p_list_signature);
end;
$$;

create function public.invite_signed_wiki_member(
  p_wiki_id uuid,
  p_email text,
  p_role text,
  p_nonce bytea,
  p_signature bytea
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.invite_wiki_member(p_wiki_id, p_email, p_role);
begin
  update public.wiki_invites set nonce = p_nonce, signature = p_signature where id = v_id;
  return v_id;
end;
$$;

-- A key that follows a signed one must be signed too.
create function public.require_key_signature()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.key_version <> old.key_version
     and exists (select 1 from public.wiki_key_signatures s
                 where s.wiki_id = new.id and s.key_version = new.key_version - 1)
     and not exists (select 1 from public.wiki_key_signatures s
                     where s.wiki_id = new.id and s.key_version = new.key_version) then
    raise exception 'update Tiddly to change this wiki';
  end if;
  return null;
end;
$$;

-- A wiki with a member list gains a member only with a new list.
create function public.require_member_list()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.wiki_member_lists l
             where l.wiki_id = new.wiki_id and l.updated_at <> now()) then
    raise exception 'update Tiddly to change this wiki';
  end if;
  return null;
end;
$$;

create constraint trigger signed_key_on_rotation
  after update of key_version on public.wikis
  deferrable initially deferred
  for each row execute function public.require_key_signature();

create constraint trigger signed_list_on_member
  after insert on public.wiki_members
  deferrable initially deferred
  for each row execute function public.require_member_list();

revoke execute on function public.require_key_signature, public.require_member_list
  from public, anon, authenticated;
revoke execute on function public.sign_wiki_members, public.create_signed_wiki,
  public.rotate_signed_wiki_key, public.add_signed_wiki_member, public.remove_signed_wiki_member,
  public.invite_signed_wiki_member from public, anon;
grant execute on function public.sign_wiki_members, public.create_signed_wiki,
  public.rotate_signed_wiki_key, public.add_signed_wiki_member, public.remove_signed_wiki_member,
  public.invite_signed_wiki_member to authenticated;
