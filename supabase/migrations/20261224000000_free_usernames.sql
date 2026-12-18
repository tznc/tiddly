-- Every signed-in user can claim a username; the paid subscription is
-- enforced when publishing (begin_publish), not when naming.

create or replace function public.claim_username(p_username text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := lower(p_username);
  v_current public.usernames;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.is_valid_username(v_name) then
    raise exception 'invalid or reserved username' using errcode = '22023';
  end if;

  delete from public.username_redirects where expires_at <= now();
  if exists (
    select 1 from public.username_redirects
    where old_username = v_name and user_id <> auth.uid()
  ) then
    raise exception 'username is taken' using errcode = '23505';
  end if;

  select * into v_current from public.usernames where user_id = auth.uid() for update;
  if v_current.username = v_name then
    return v_name;
  end if;

  if v_current.user_id is null then
    insert into public.usernames (user_id, username) values (auth.uid(), v_name);
    return v_name;
  end if;

  if v_current.changed_at > now() - interval '30 days' then
    raise exception 'username can change once every 30 days' using errcode = 'PT429';
  end if;
  -- Taking back one's own redirecting name ends that redirect.
  delete from public.username_redirects where old_username = v_name;
  update public.usernames set username = v_name, changed_at = now()
    where user_id = auth.uid();
  insert into public.username_redirects (old_username, user_id, expires_at)
    values (v_current.username, auth.uid(), now() + interval '90 days')
    on conflict (old_username) do update
      set user_id = excluded.user_id, expires_at = excluded.expires_at;
  return v_name;
exception
  when unique_violation then
    raise exception 'username is taken' using errcode = '23505';
end;
$$;
