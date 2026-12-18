-- Public wiki publishing on pub.tiddly.app.
--
-- Usernames are the public namespace. R2 objects are keyed by the published
-- wiki's id, not by username, so a rename changes no objects: the serving
-- Worker resolves <username>/<slug> through resolve_published().

create function public.is_valid_username(p_username text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_username ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    and length(p_username) between 3 and 30
    and p_username not in (
      'about', 'admin', 'api', 'app', 'assets', 'auth', 'billing', 'blog',
      'cdn', 'docs', 'help', 'login', 'logout', 'mail', 'pub', 'public',
      'robots', 'root', 'settings', 'signup', 'sitemap', 'static', 'status',
      'support', 'system', 'tiddly', 'tiddlywiki', 'www'
    )
$$;

create table public.usernames (
  user_id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (public.is_valid_username(username)),
  changed_at timestamptz not null default now()
);

-- A renamed username redirects to its owner's new name for 90 days and
-- cannot be claimed by anyone else until then.
create table public.username_redirects (
  old_username text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null
);

create table public.published_wikis (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 1 and 64),
  mode text not null check (mode in ('static', 'interactive')),
  -- R2 prefix of the live version (w/<id>/<version>/); null until the first
  -- publish commits. Flipping it is the atomic publish step.
  current_version text,
  size_bytes bigint not null default 0,
  file_count integer not null default 0,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id, slug)
);

alter table public.usernames enable row level security;
alter table public.username_redirects enable row level security;
alter table public.published_wikis enable row level security;

create policy "users read their own username" on public.usernames
  for select to authenticated using (user_id = auth.uid());
create policy "owners read their published wikis" on public.published_wikis
  for select to authenticated using (owner_id = auth.uid());
-- Names change through claim_username(), and publish state through the
-- publish Edge Function (service role). Revoking writes makes a client write
-- fail loudly instead of matching no rows.
revoke insert, update, delete, truncate on public.usernames, public.username_redirects,
  public.published_wikis from anon, authenticated;
revoke select on public.username_redirects from anon, authenticated;

create function public.claim_username(p_username text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := lower(p_username);
  v_current public.usernames;
begin
  perform public.require_sync_entitlement();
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

-- Called by the serving Worker with the anon key. Returns no row for an
-- unknown name or slug, an unpublished wiki, or a lapsed subscription.
create function public.resolve_published(p_username text, p_slug text)
returns table (wiki_id uuid, mode text, current_version text, redirect_to text)
language sql
stable
security definer
set search_path = ''
as $$
  select null::uuid, null::text, null::text, u.username
    from public.username_redirects r
    join public.usernames u on u.user_id = r.user_id
    where r.old_username = lower(p_username) and r.expires_at > now()
  union all
  select w.id, w.mode, w.current_version, null
    from public.usernames u
    join public.published_wikis w on w.owner_id = u.user_id
    join public.entitlements e on e.user_id = u.user_id
    where u.username = lower(p_username)
      and w.slug = lower(p_slug)
      and w.current_version is not null
      and e.status in ('active', 'trialing')
      and e.current_period_end > now()
$$;

revoke all on function public.claim_username(text) from public, anon;
grant execute on function public.claim_username(text) to authenticated;
revoke all on function public.resolve_published(text, text) from public;
grant execute on function public.resolve_published(text, text) to anon, authenticated;
