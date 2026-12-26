-- my_wiki_invites gains the wiki's name, so an invitee can tell which wiki an
-- invite is for. The return type changes, so drop and recreate.
drop function public.my_wiki_invites();
create function public.my_wiki_invites()
returns table (
  id uuid,
  wiki_id uuid,
  role text,
  invited_by_email text,
  accepted boolean,
  created_at timestamptz,
  wiki_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, i.wiki_id, i.role, lower(u.email), i.accepted_by is not null, i.created_at, w.name
  from public.wiki_invites i
  join public.wikis w on w.id = i.wiki_id
  join auth.users u on u.id = i.invited_by
  where i.email = public.my_confirmed_email()
  order by i.created_at
$$;

revoke execute on function public.my_wiki_invites from public, anon;
grant execute on function public.my_wiki_invites to authenticated;
