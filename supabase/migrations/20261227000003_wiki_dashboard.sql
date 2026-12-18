-- Dashboard data for synced wikis on tiddly.app.
--
-- A wiki's display name is sealed with the wiki key, so the server stores
-- ciphertext only. Clients list, size, delete and leave wikis through the
-- functions below.

create table public.wiki_metadata (
  wiki_id uuid primary key references public.wikis (id) on delete cascade,
  key_version int not null,
  ciphertext bytea not null check (octet_length(ciphertext) <= 4096),
  updated_at timestamptz not null default now()
);

alter table public.wiki_metadata enable row level security;
create policy "members read wiki metadata" on public.wiki_metadata
  for select to authenticated using (public.wiki_role(wiki_id) is not null);
revoke insert, update, delete, truncate on public.wiki_metadata from anon, authenticated;

create function public.set_wiki_metadata(p_wiki_id uuid, p_key_version int, p_ciphertext bytea)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(public.wiki_role(p_wiki_id), '') not in ('owner', 'editor') then
    raise exception 'not allowed to change this wiki' using errcode = '42501';
  end if;
  if octet_length(p_ciphertext) > 4096 then
    raise exception 'metadata is too large' using errcode = '22023';
  end if;
  if p_key_version <> (select key_version from public.wikis where id = p_wiki_id) then
    raise exception 'stale key version' using errcode = '40001';
  end if;
  insert into public.wiki_metadata (wiki_id, key_version, ciphertext)
    values (p_wiki_id, p_key_version, p_ciphertext)
    on conflict (wiki_id) do update
      set key_version = excluded.key_version, ciphertext = excluded.ciphertext, updated_at = now();
end;
$$;

-- One row per membership of the caller. Wiki keys are wrapped per device:
-- read this device's wrap from `wiki_device_keys`.
create function public.my_wikis()
returns table (
  wiki_id uuid,
  slug text,
  role text,
  owner_username text,
  key_version int,
  metadata bytea,
  metadata_key_version int,
  last_sync_id bigint,
  last_change_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select w.id, w.slug, m.role, u.username, w.key_version,
    md.ciphertext, md.key_version, w.last_sync_id, c.created_at
  from public.wiki_members m
  join public.wikis w on w.id = m.wiki_id
  left join public.usernames u on u.user_id = w.created_by
  left join public.wiki_metadata md on md.wiki_id = w.id
  left join public.changes c on c.wiki_id = w.id and c.sync_id = w.last_sync_id
  where m.user_id = auth.uid()
$$;

-- Stored bytes per wiki the caller owns: change payloads and asset objects.
create function public.sync_usage()
returns table (wiki_id uuid, change_bytes bigint, asset_bytes bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select w.id,
    coalesce((select sum(octet_length(c.payload)) from public.changes c where c.wiki_id = w.id), 0)::bigint,
    coalesce((
      select sum((o.metadata ->> 'size')::bigint) from storage.objects o
      where o.bucket_id = 'wiki-assets' and o.name like w.id::text || '/%'
    ), 0)::bigint
  from public.wikis w
  where w.created_by = auth.uid()
$$;

-- Owner only. Members, changes, metadata and slug redirects go with it.
-- Asset objects stay in Storage for now; removing them is a follow-up.
create function public.delete_wiki(p_wiki_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(public.wiki_role(p_wiki_id), '') <> 'owner' then
    raise exception 'only the owner can delete a wiki' using errcode = '42501';
  end if;
  delete from public.wikis where id = p_wiki_id;
end;
$$;

-- Non-owners only. The owner deletes instead.
create function public.leave_wiki(p_wiki_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := public.wiki_role(p_wiki_id);
begin
  if v_role is null then
    raise exception 'not a member of this wiki' using errcode = '42501';
  end if;
  if v_role = 'owner' then
    raise exception 'the owner cannot leave; delete the wiki instead' using errcode = '22023';
  end if;
  delete from public.wiki_members where wiki_id = p_wiki_id and user_id = auth.uid();
end;
$$;

revoke execute on function public.set_wiki_metadata, public.my_wikis, public.sync_usage,
  public.delete_wiki, public.leave_wiki from public, anon;
grant execute on function public.set_wiki_metadata, public.my_wikis, public.sync_usage,
  public.delete_wiki, public.leave_wiki to authenticated;
