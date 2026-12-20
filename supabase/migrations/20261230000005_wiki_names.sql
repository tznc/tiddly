-- Plaintext wiki names for the tiddly.app dashboard. The app sets the name
-- when it turns on sync; the sealed name in wiki_metadata stays for clients
-- that read it.

alter table public.wikis add column name text
  check (name is null or char_length(name) between 1 and 200);

create function public.set_wiki_name(p_wiki_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(p_name);
begin
  if coalesce(public.wiki_role(p_wiki_id), '') not in ('owner', 'editor') then
    raise exception 'not allowed to rename this wiki' using errcode = '42501';
  end if;
  if v_name is null or char_length(v_name) not between 1 and 200 then
    raise exception 'a wiki name is 1 to 200 characters' using errcode = '22023';
  end if;
  update public.wikis set name = v_name where id = p_wiki_id;
end;
$$;

revoke execute on function public.set_wiki_name from public, anon;
grant execute on function public.set_wiki_name to authenticated;

-- my_wikis gains the name. The return type changes, so drop and recreate.
drop function public.my_wikis();
create function public.my_wikis()
returns table (
  wiki_id uuid,
  slug text,
  name text,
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
  select w.id, w.slug, w.name, m.role, u.username, w.key_version,
    md.ciphertext, md.key_version, w.last_sync_id, c.created_at
  from public.wiki_members m
  join public.wikis w on w.id = m.wiki_id
  left join public.usernames u on u.user_id = w.created_by
  left join public.wiki_metadata md on md.wiki_id = w.id
  left join public.changes c on c.wiki_id = w.id and c.sync_id = w.last_sync_id
  where m.user_id = auth.uid()
$$;

revoke execute on function public.my_wikis from public, anon;
grant execute on function public.my_wikis to authenticated;
