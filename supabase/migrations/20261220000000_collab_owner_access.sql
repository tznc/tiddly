-- Collaboration: a synced wiki is available while its owner pays.
--
-- Invited members need no subscription of their own. When the owner's
-- subscription lapses, every member, the owner included, loses server access
-- at once. Membership rows, wrapped keys and changes stay, so access returns
-- when the owner pays again. Creating a wiki still needs the caller's own
-- subscription (`create_wiki`).

-- True when the caller is a member of the wiki and the wiki's owner has an
-- active subscription. False for non-members, so it reveals nothing about
-- other wikis.
create function public.wiki_owner_entitled(p_wiki_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.wikis w
    join public.wiki_members m on m.wiki_id = w.id and m.user_id = auth.uid()
    join public.entitlements e on e.user_id = w.created_by
    where w.id = p_wiki_id
      and e.status in ('active', 'trialing')
      and e.current_period_end > now()
  )
$$;

-- The caller's role in the wiki while its owner pays; null otherwise.
create function public.wiki_access(p_wiki_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select public.wiki_role(p_wiki_id) where public.wiki_owner_entitled(p_wiki_id)
$$;

revoke execute on function public.wiki_owner_entitled, public.wiki_access from public, anon;
grant execute on function public.wiki_owner_entitled, public.wiki_access to authenticated;

drop policy "members read their wikis" on public.wikis;
create policy "members read their wikis" on public.wikis
  for select to authenticated using (public.wiki_access(id) is not null);

drop policy "members read wiki membership" on public.wiki_members;
create policy "members read wiki membership" on public.wiki_members
  for select to authenticated using (public.wiki_access(wiki_id) is not null);

drop policy "members read changes" on public.changes;
create policy "members read changes" on public.changes
  for select to authenticated using (public.wiki_access(wiki_id) is not null);

drop policy "paid members receive wiki broadcasts" on realtime.messages;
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
        and public.wiki_access(m.wiki_id) is not null
    )
  );

drop policy "paid members read wiki assets" on storage.objects;
create policy "members of paid wikis read wiki assets"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'wiki-assets'
    and public.wiki_access(public.asset_wiki_id(name)) is not null
  );

drop policy "paid writers upload wiki assets" on storage.objects;
create policy "writers of paid wikis upload wiki assets"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'wiki-assets'
    and public.wiki_access(public.asset_wiki_id(name)) in ('owner', 'editor')
  );

-- Same as before, except that the owner's subscription, not the caller's,
-- decides whether the push is allowed.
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
  if public.wiki_role(p_wiki_id) is not null and not public.wiki_owner_entitled(p_wiki_id) then
    raise exception 'sync requires a paid subscription' using errcode = 'PT402';
  end if;
  if coalesce(public.wiki_access(p_wiki_id), '') not in ('owner', 'editor') then
    raise exception 'not allowed to write to this wiki' using errcode = '42501';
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
