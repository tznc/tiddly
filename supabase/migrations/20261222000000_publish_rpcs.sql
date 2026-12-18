-- Publish state transitions, called only by the publish Edge Function with
-- the service role after it has authenticated the user. The function owns
-- R2: it uploads to w/<wiki_id>/<version>/, verifies the objects, commits
-- here, then rewrites routes/<username>/<slug>.json and deletes the
-- replaced version.

alter table public.published_wikis
  add column pending_version text,
  add column pending_mode text check (pending_mode in ('static', 'interactive')),
  add column pending_started_at timestamptz;

create function public.publish_limit(p_name text)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select case p_name
    when 'wikis' then 20
    when 'bytes' then 500 * 1024 * 1024
    when 'files' then 20000
  end::bigint
$$;

create function public.check_publish_size(p_size bigint, p_files integer)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_size < 0 or p_files < 1 then
    raise exception 'invalid size' using errcode = '22023';
  end if;
  if p_size > public.publish_limit('bytes') then
    raise exception 'a published wiki can be at most 500 MB' using errcode = 'PT413';
  end if;
  if p_files > public.publish_limit('files') then
    raise exception 'a published wiki can have at most 20000 files' using errcode = 'PT413';
  end if;
end;
$$;

create function public.begin_publish(
  p_user uuid,
  p_slug text,
  p_mode text,
  p_size bigint,
  p_files integer
)
returns table (wiki_id uuid, version text, previous_version text, abandoned_version text, username text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text;
  v_wiki public.published_wikis;
  v_version text := to_char(now(), 'YYYYMMDD"T"HH24MISS') || '-' || substr(md5(gen_random_uuid()::text), 1, 8);
begin
  if not exists (
    select 1 from public.entitlements e
    where e.user_id = p_user and e.status in ('active', 'trialing') and e.current_period_end > now()
  ) then
    raise exception 'publishing requires a paid subscription' using errcode = 'PT402';
  end if;
  select u.username into v_username from public.usernames u where u.user_id = p_user;
  if v_username is null then
    raise exception 'claim a username first' using errcode = 'P0002';
  end if;
  if p_mode not in ('static', 'interactive') then
    raise exception 'mode must be static or interactive' using errcode = '22023';
  end if;
  perform public.check_publish_size(p_size, p_files);

  select * into v_wiki from public.published_wikis w
    where w.owner_id = p_user and w.slug = lower(p_slug) for update;
  if v_wiki.id is null then
    if (select count(*) from public.published_wikis w where w.owner_id = p_user) >= public.publish_limit('wikis') then
      raise exception 'you can publish at most 20 wikis' using errcode = 'PT413';
    end if;
    insert into public.published_wikis (owner_id, slug, mode)
      values (p_user, lower(p_slug), p_mode)
      returning * into v_wiki;
  end if;

  update public.published_wikis w
    set pending_version = v_version, pending_mode = p_mode, pending_started_at = now()
    where w.id = v_wiki.id;
  return query select v_wiki.id, v_version, v_wiki.current_version, v_wiki.pending_version, v_username;
end;
$$;

-- p_size and p_files are what the Edge Function counted in R2, not what the
-- client declared.
create function public.commit_publish(
  p_user uuid,
  p_wiki_id uuid,
  p_version text,
  p_size bigint,
  p_files integer
)
returns table (replaced_version text, username text, slug text, mode text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wiki public.published_wikis;
begin
  select * into v_wiki from public.published_wikis w
    where w.id = p_wiki_id and w.owner_id = p_user for update;
  if v_wiki.id is null or v_wiki.pending_version is distinct from p_version then
    raise exception 'no matching publish in progress' using errcode = 'P0002';
  end if;
  perform public.check_publish_size(p_size, p_files);

  -- The mode chosen at begin goes live with its version.
  update public.published_wikis w
    set current_version = p_version, mode = v_wiki.pending_mode,
        pending_version = null, pending_mode = null, pending_started_at = null,
        size_bytes = p_size, file_count = p_files, published_at = now()
    where w.id = p_wiki_id;
  return query
    select v_wiki.current_version, u.username, v_wiki.slug, v_wiki.pending_mode
    from public.usernames u where u.user_id = p_user;
end;
$$;

create function public.unpublish(p_user uuid, p_slug text)
returns table (wiki_id uuid, live_version text, pending_version text, username text, slug text)
language sql
security definer
set search_path = ''
as $$
  with gone as (
    delete from public.published_wikis w
    where w.owner_id = p_user and w.slug = lower(p_slug)
    returning w.id, w.current_version, w.pending_version, w.slug
  )
  select g.id, g.current_version, g.pending_version, u.username, g.slug
  from gone g join public.usernames u on u.user_id = p_user
$$;

revoke all on function public.begin_publish(uuid, text, text, bigint, integer) from public, anon, authenticated;
revoke all on function public.commit_publish(uuid, uuid, text, bigint, integer) from public, anon, authenticated;
revoke all on function public.unpublish(uuid, text) from public, anon, authenticated;
grant execute on function public.begin_publish(uuid, text, text, bigint, integer) to service_role;
grant execute on function public.commit_publish(uuid, uuid, text, bigint, integer) to service_role;
grant execute on function public.unpublish(uuid, text) to service_role;
