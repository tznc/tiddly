-- Who sent an invite, so the invited person can see their safety number with
-- the owner before they are a member. Same rule as my_wiki_invites: only the
-- signed-in user whose confirmed email the invite names; else null.
create function public.wiki_invite_sender(p_invite_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select i.invited_by from public.wiki_invites i
  where i.id = p_invite_id and i.email = public.my_confirmed_email()
$$;

revoke execute on function public.wiki_invite_sender from public, anon;
grant execute on function public.wiki_invite_sender to authenticated;
