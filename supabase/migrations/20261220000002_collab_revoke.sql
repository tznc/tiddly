-- Removing a member rotates the wiki key.
--
-- The owner's device makes a new wiki key, wraps it to every remaining
-- member, and seals the previous key under the new one. `revoke_wiki_member`
-- stores all of it in one transaction, so the removed member never receives
-- a key for later changes.
--
-- `wiki_key_history` row v holds key v-1 sealed under key v, and the last
-- sync id before key v took over. A member (or a new device) unwraps the
-- current key and walks back through the history to read older changes.
-- Clients refuse a row under key v-1 after that sync id, so a removed member
-- who still holds key v-1 cannot slip changes in later, even with the
-- server's help. The client seals the sync id with the previous key, so the
-- server cannot move it. The server sees only ciphertext.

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
  for select to authenticated using (public.wiki_access(wiki_id) is not null);

create function public.revoke_wiki_member(
  p_wiki_id uuid,
  p_user_id uuid,
  p_key_version int,
  p_last_sync_id bigint,
  p_members uuid[],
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
  if public.wiki_role(p_wiki_id) is distinct from 'owner' then
    raise exception 'only owners can remove members' using errcode = '42501';
  end if;
  if not public.wiki_owner_entitled(p_wiki_id) then
    raise exception 'sharing requires a paid subscription' using errcode = 'PT402';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'the owner cannot be removed' using errcode = '22023';
  end if;
  if coalesce(array_length(p_members, 1), 0) <> coalesce(array_length(p_wrapped_keys, 1), 0) then
    raise exception 'members and wrapped keys differ in length' using errcode = '22023';
  end if;

  -- Row lock: serializes with pushes, invites and other removals.
  select w.key_version, w.last_sync_id into v_current, v_last
    from public.wikis w where w.id = p_wiki_id for update;
  if p_key_version <> v_current + 1 then
    raise exception 'stale key version' using errcode = '40001';
  end if;
  if p_last_sync_id is distinct from v_last then
    raise exception 'the wiki has changes this device has not seen' using errcode = '40001';
  end if;

  delete from public.wiki_members m where m.wiki_id = p_wiki_id and m.user_id = p_user_id;
  if not found then
    raise exception 'not a member of this wiki' using errcode = '22023';
  end if;

  -- The caller saw the member list before wrapping; it must still be exact.
  if (select array_agg(m.user_id order by m.user_id) from public.wiki_members m
        where m.wiki_id = p_wiki_id)
     is distinct from
     (select array_agg(u order by u) from unnest(p_members) u) then
    raise exception 'wrapped keys must cover exactly the remaining members' using errcode = '40001';
  end if;

  update public.wiki_members m
    set wrapped_key = k.wrapped_key, key_version = p_key_version
    from unnest(p_members, p_wrapped_keys) as k(user_id, wrapped_key)
    where m.wiki_id = p_wiki_id and m.user_id = k.user_id;
  insert into public.wiki_key_history (wiki_id, key_version, rotated_at_sync_id, prev_key_sealed)
    values (p_wiki_id, p_key_version, v_last, p_prev_key_sealed);
  update public.wikis set key_version = p_key_version where id = p_wiki_id;
end;
$$;

revoke execute on function public.revoke_wiki_member from public, anon;
grant execute on function public.revoke_wiki_member to authenticated;
