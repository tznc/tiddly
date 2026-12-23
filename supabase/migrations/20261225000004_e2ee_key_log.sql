-- Key transparency: an append-only log of every account's identity key and
-- live devices.
--
-- Whenever an account's identity or device list changes, one leaf is
-- appended at commit: SHA-256(0x00 || 'tiddly/keylog/v1' || user id ||
-- identity key || SHA-256 of the live devices in id order). Clients rebuild
-- the RFC 6962 Merkle tree over all leaves and check that the log only
-- grows, that the newest leaf for their own account matches what they know,
-- and that the newest leaf for each member matches the keys they are shown.
-- Members also compare log heads inside their signed changes, so a server
-- showing different logs to different members is noticed.

create table public.key_log (
  seq bigint primary key generated always as identity,
  user_id uuid not null,
  leaf bytea not null check (octet_length(leaf) = 32),
  created_at timestamptz not null default now()
);

create index key_log_user_idx on public.key_log (user_id, seq);

-- One row, locked by every append, so sequence order is commit order.
create table public.key_log_lock (id boolean primary key default true check (id));
insert into public.key_log_lock default values;

alter table public.key_log enable row level security;
alter table public.key_log_lock enable row level security;
revoke insert, update, delete on public.key_log, public.key_log_lock from anon, authenticated;

create policy "signed-in users read the key log" on public.key_log
  for select to authenticated using (true);

-- The leaf for an account's current identity and live devices.
create function public.key_log_leaf(p_user_id uuid)
returns bytea
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.sha256(
    '\x00'::bytea || convert_to('tiddly/keylog/v1', 'UTF8') || uuid_send(p_user_id) || i.identity_key
    || pg_catalog.sha256(coalesce((
      select string_agg(
        uuid_send(d.id) || case when d.kind = 'recovery' then '\x01'::bytea else '\x00'::bytea end
          || d.x25519 || pg_catalog.sha256(d.kem) || d.signing || d.cert_sig,
        ''::bytea order by d.id)
      from public.devices d where d.user_id = p_user_id and d.revoked_at is null
    ), ''::bytea))
  )
  from public.account_identities i where i.user_id = p_user_id
$$;

create function public.append_key_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_leaf bytea := public.key_log_leaf(new.user_id);
begin
  if v_leaf is null then
    return null;
  end if;
  perform 1 from public.key_log_lock for update;
  if v_leaf is distinct from (
    select l.leaf from public.key_log l where l.user_id = new.user_id order by l.seq desc limit 1
  ) then
    insert into public.key_log (user_id, leaf) values (new.user_id, v_leaf);
  end if;
  return null;
end;
$$;

revoke execute on function public.append_key_log from public, anon, authenticated;
revoke execute on function public.key_log_leaf from public, anon;
grant execute on function public.key_log_leaf to authenticated;

-- Deferred to commit, so an RPC that changes several rows appends one leaf
-- for the final state.
create constraint trigger key_log_on_identity
  after insert or update on public.account_identities
  deferrable initially deferred
  for each row execute function public.append_key_log();

create constraint trigger key_log_on_devices
  after insert or update on public.devices
  deferrable initially deferred
  for each row execute function public.append_key_log();
