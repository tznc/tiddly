-- Who is in a shared wiki, as members see each other.
--
-- A member's name is their sign-in provider's name (Google's `full_name` or
-- `name`), or their email when the provider gave none. Members of a wiki
-- whose owner pays see each other's names and emails; nobody else does.

create function public.display_name_of(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
    u.email
  )
  from auth.users u where u.id = p_user_id
$$;

create function public.my_display_name()
returns text
language sql
stable
security definer
set search_path = ''
as $$ select public.display_name_of(auth.uid()) $$;

create function public.wiki_member_directory(p_wiki_id uuid)
returns table (user_id uuid, role text, display_name text, email text, is_me boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, m.role, public.display_name_of(m.user_id), u.email, m.user_id = auth.uid()
  from public.wiki_members m
  join auth.users u on u.id = m.user_id
  where m.wiki_id = p_wiki_id and public.wiki_access(p_wiki_id) is not null
  order by m.created_at
$$;

revoke execute on function public.display_name_of from public, anon, authenticated;
revoke execute on function public.my_display_name, public.wiki_member_directory from public, anon;
grant execute on function public.my_display_name, public.wiki_member_directory to authenticated;
