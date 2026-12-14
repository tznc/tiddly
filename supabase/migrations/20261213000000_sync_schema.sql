-- Cross-device, multi-user sync for tiddly wikis.
--
-- Content is end-to-end encrypted: the server stores ciphertext and
-- ordering metadata only. Clients merge (per-field LWW, text CRDT).
--
-- Ordering: each wiki keeps a counter (`wikis.last_sync_id`). `push_changes`
-- bumps it while holding the wiki row lock, so sync ids become visible in
-- commit order and a client reading `sync_id > cursor` never skips a change.

-- Sync is a paid feature. Stripe webhooks (service role) write this table;
-- users can read only their own row. `current_period_end` also guards
-- against a missed cancellation webhook.
create table public.entitlements (
  user_id uuid primary key references auth.users (id) on delete cascade,
  stripe_customer_id text unique,
  stripe_subscription_id text,
  status text not null,
  current_period_end timestamptz not null,
  updated_at timestamptz not null default now()
);

alter table public.entitlements enable row level security;
create policy "users read their own entitlement" on public.entitlements
  for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.entitlements from anon, authenticated;

create function public.has_sync_entitlement()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.entitlements
    where user_id = auth.uid()
      and status in ('active', 'trialing')
      and current_period_end > now()
  )
$$;

-- PostgREST maps errcode PT402 to HTTP 402 Payment Required.
create function public.require_sync_entitlement()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_sync_entitlement() then
    raise exception 'sync requires a paid subscription' using errcode = 'PT402';
  end if;
end;
$$;

-- X25519 public key per user. Readable by any signed-in user so that wiki
-- owners can wrap a wiki key for a new member. Insert-only: replacing a key
-- would orphan every wrapped wiki key.
create table public.user_public_keys (
  user_id uuid primary key references auth.users (id) on delete cascade,
  public_key bytea not null check (octet_length(public_key) = 32),
  created_at timestamptz not null default now()
);

-- Private key encrypted under a key derived from the user's recovery
-- passphrase. Lets a new device recover the private key.
create table public.user_key_backups (
  user_id uuid primary key references auth.users (id) on delete cascade,
  ciphertext bytea not null,
  kdf_params jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.wikis (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users (id),
  last_sync_id bigint not null default 0,
  key_version int not null default 1,
  created_at timestamptz not null default now()
);

-- `wrapped_key`: the wiki's symmetric key sealed to the member's public key.
create table public.wiki_members (
  wiki_id uuid not null references public.wikis (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  key_version int not null,
  wrapped_key bytea not null,
  created_at timestamptz not null default now(),
  primary key (wiki_id, user_id)
);

create index wiki_members_user_idx on public.wiki_members (user_id);

-- `tiddler_key`: HMAC(wiki key, title). Lets concurrent creates of one title
-- converge without the server learning the title.
-- `payload`: nonce || XChaCha20-Poly1305 ciphertext of the change.
create table public.changes (
  wiki_id uuid not null references public.wikis (id) on delete cascade,
  sync_id bigint not null,
  tiddler_key bytea not null check (octet_length(tiddler_key) = 32),
  device_id uuid not null,
  author_id uuid not null references auth.users (id),
  key_version int not null,
  payload bytea not null,
  created_at timestamptz not null default now(),
  primary key (wiki_id, sync_id)
);

-- Role check for RLS. Security definer so policies on wiki_members do not
-- recurse into themselves.
create function public.wiki_role(p_wiki_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select role from public.wiki_members
  where wiki_id = p_wiki_id and user_id = auth.uid()
$$;

alter table public.user_public_keys enable row level security;
alter table public.user_key_backups enable row level security;
alter table public.wikis enable row level security;
alter table public.wiki_members enable row level security;
alter table public.changes enable row level security;

create policy "signed-in users read public keys" on public.user_public_keys
  for select to authenticated using (true);
create policy "users add their own public key" on public.user_public_keys
  for insert to authenticated with check (user_id = auth.uid());

create policy "users manage their own key backup" on public.user_key_backups
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "members read their wikis" on public.wikis
  for select to authenticated using (public.has_sync_entitlement() and public.wiki_role(id) is not null);

create policy "members read wiki membership" on public.wiki_members
  for select to authenticated using (public.has_sync_entitlement() and public.wiki_role(wiki_id) is not null);

create policy "members read changes" on public.changes
  for select to authenticated using (public.has_sync_entitlement() and public.wiki_role(wiki_id) is not null);

-- Writes to wikis, wiki_members and changes go through the functions below.
revoke insert, update, delete on public.wikis, public.wiki_members, public.changes
  from anon, authenticated;

create function public.create_wiki(p_wrapped_key bytea)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wiki_id uuid;
begin
  perform public.require_sync_entitlement();
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  insert into public.wikis (created_by) values (auth.uid())
    returning id into v_wiki_id;
  insert into public.wiki_members (wiki_id, user_id, role, key_version, wrapped_key)
    values (v_wiki_id, auth.uid(), 'owner', 1, p_wrapped_key);
  return v_wiki_id;
end;
$$;

create function public.add_wiki_member(
  p_wiki_id uuid,
  p_user_id uuid,
  p_role text,
  p_wrapped_key bytea
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_sync_entitlement();
  if public.wiki_role(p_wiki_id) is distinct from 'owner' then
    raise exception 'only owners can add members' using errcode = '42501';
  end if;
  insert into public.wiki_members (wiki_id, user_id, role, key_version, wrapped_key)
    select p_wiki_id, p_user_id, p_role, w.key_version, p_wrapped_key
    from public.wikis w where w.id = p_wiki_id;
end;
$$;

-- Appends a batch of encrypted changes and returns the sync id range
-- assigned to it, in input order.
create function public.push_changes(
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
  perform public.require_sync_entitlement();
  if coalesce(public.wiki_role(p_wiki_id), '') not in ('owner', 'editor') then
    raise exception 'not allowed to write to this wiki' using errcode = '42501';
  end if;
  if coalesce(array_length(p_tiddler_keys, 1), 0) <> v_count then
    raise exception 'tiddler_keys and payloads differ in length' using errcode = '22023';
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

revoke execute on function public.wiki_role, public.create_wiki,
  public.add_wiki_member, public.push_changes, public.has_sync_entitlement,
  public.require_sync_entitlement from public, anon;
grant execute on function public.wiki_role, public.create_wiki,
  public.add_wiki_member, public.push_changes, public.has_sync_entitlement,
  public.require_sync_entitlement to authenticated;
