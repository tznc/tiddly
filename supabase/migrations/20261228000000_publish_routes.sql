-- What the publish function needs to keep R2's route objects in step with
-- the database: live wikis (and whether their owner is still paying), live
-- rename redirects, and renaming on a user's behalf. Service role only.

create function public.published_routes(p_user uuid default null)
returns table (owner_id uuid, username text, slug text, wiki_id uuid, version text, mode text, entitled boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select w.owner_id, u.username, w.slug, w.id, w.current_version, w.mode,
    exists (
      select 1 from public.entitlements e
      where e.user_id = w.owner_id and e.status in ('active', 'trialing') and e.current_period_end > now()
    )
  from public.published_wikis w
  join public.usernames u on u.user_id = w.owner_id
  where w.current_version is not null and (p_user is null or w.owner_id = p_user)
$$;

create function public.active_username_redirects()
returns table (old_username text, redirect_to text, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select r.old_username, u.username, r.expires_at
  from public.username_redirects r
  join public.usernames u on u.user_id = r.user_id
  where r.expires_at > now()
$$;

-- claim_username() reads auth.uid(), so run it with the user's claims and
-- put the caller's claims back afterwards.
create function public.claim_username_as(p_user uuid, p_username text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_saved text := current_setting('request.jwt.claims', true);
  v_name text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  begin
    v_name := public.claim_username(p_username);
  exception when others then
    perform set_config('request.jwt.claims', coalesce(v_saved, ''), true);
    raise;
  end;
  perform set_config('request.jwt.claims', coalesce(v_saved, ''), true);
  return v_name;
end;
$$;

revoke all on function public.published_routes(uuid) from public, anon, authenticated;
revoke all on function public.active_username_redirects() from public, anon, authenticated;
revoke all on function public.claim_username_as(uuid, text) from public, anon, authenticated;
grant execute on function public.published_routes(uuid) to service_role;
grant execute on function public.active_username_redirects() to service_role;
grant execute on function public.claim_username_as(uuid, text) to service_role;
