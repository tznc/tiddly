-- Private wiki routes on tiddly.app: /:username/:slug.
--
-- Slugs are plain text and unique per owner. Wiki names and contents stay
-- end-to-end encrypted. A renamed slug redirects to its wiki for 90 days and
-- stays reserved for that wiki until then.

alter table public.wikis add column slug text;

update public.wikis set slug = 'wiki-' || right(replace(id::text, '-', ''), 12);

alter table public.wikis
  alter column slug set not null,
  add constraint wikis_slug_format
    check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 1 and 64),
  add constraint wikis_created_by_slug_key unique (created_by, slug);

-- New wikis get a default slug from their id, so `create_wiki` needs no
-- change. Clients rename it with `rename_wiki`.
create function public.wikis_default_slug()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.slug is null then
    new.slug := 'wiki-' || right(replace(new.id::text, '-', ''), 12);
  end if;
  return new;
end;
$$;

create trigger wikis_default_slug before insert on public.wikis
  for each row execute function public.wikis_default_slug();

create table public.wiki_slug_redirects (
  owner_id uuid not null references auth.users (id) on delete cascade,
  old_slug text not null,
  wiki_id uuid not null references public.wikis (id) on delete cascade,
  expires_at timestamptz not null,
  primary key (owner_id, old_slug)
);

alter table public.wiki_slug_redirects enable row level security;
revoke all on public.wiki_slug_redirects from anon, authenticated;
-- Slugs change only through rename_wiki().
revoke update on public.wikis from anon, authenticated;

create function public.is_valid_wiki_slug(p_slug text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(p_slug) between 1 and 64, false)
$$;

-- True when no wiki of p_owner other than p_except uses or reserves p_slug.
create function public.wiki_slug_free(p_owner uuid, p_slug text, p_except uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
      select 1 from public.wikis
      where created_by = p_owner and slug = p_slug and id is distinct from p_except
    )
    and not exists (
      select 1 from public.wiki_slug_redirects
      where owner_id = p_owner and old_slug = p_slug
        and expires_at > now() and wiki_id is distinct from p_except
    )
$$;

-- For a new synced wiki of the caller.
create function public.slug_available(p_slug text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_valid_wiki_slug(p_slug)
    and public.wiki_slug_free(auth.uid(), p_slug, null)
$$;

-- Owners and editors rename. The slug is unique per owner, not per caller.
create function public.rename_wiki(p_wiki_id uuid, p_slug text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wiki public.wikis;
begin
  if coalesce(public.wiki_role(p_wiki_id), '') not in ('owner', 'editor') then
    raise exception 'not allowed to rename this wiki' using errcode = '42501';
  end if;
  if not public.is_valid_wiki_slug(p_slug) then
    raise exception 'invalid slug' using errcode = '22023';
  end if;

  select * into v_wiki from public.wikis where id = p_wiki_id for update;
  if v_wiki.slug = p_slug then
    return p_slug;
  end if;
  if not public.wiki_slug_free(v_wiki.created_by, p_slug, p_wiki_id) then
    raise exception 'slug is taken' using errcode = '23505';
  end if;

  delete from public.wiki_slug_redirects
    where owner_id = v_wiki.created_by and (old_slug = p_slug or expires_at <= now());
  update public.wikis set slug = p_slug where id = p_wiki_id;
  insert into public.wiki_slug_redirects (owner_id, old_slug, wiki_id, expires_at)
    values (v_wiki.created_by, v_wiki.slug, p_wiki_id, now() + interval '90 days')
    on conflict (owner_id, old_slug) do update
      set wiki_id = excluded.wiki_id, expires_at = excluded.expires_at;
  return p_slug;
end;
$$;

-- Resolves /:username/:slug for a member, following username and slug
-- redirects. Returns the canonical username and slug so the client can
-- replace the URL. Returns no row for non-members, so existence cannot be
-- probed.
create function public.resolve_wiki(p_username text, p_slug text)
returns table (wiki_id uuid, role text, username text, slug text)
language sql
stable
security definer
set search_path = ''
as $$
  with owner as (
    select u.user_id from public.usernames u where u.username = lower(p_username)
    union all
    select r.user_id from public.username_redirects r
    where r.old_username = lower(p_username) and r.expires_at > now()
    limit 1
  ),
  wiki as (
    select w.id, 0 as rank from public.wikis w, owner o
    where w.created_by = o.user_id and w.slug = p_slug
    union all
    select r.wiki_id, 1 from public.wiki_slug_redirects r, owner o
    where r.owner_id = o.user_id and r.old_slug = p_slug and r.expires_at > now()
    order by rank
    limit 1
  )
  select w.id, public.wiki_role(w.id), u.username, w.slug
  from wiki x
  join public.wikis w on w.id = x.id
  join public.usernames u on u.user_id = w.created_by
  where public.wiki_role(w.id) is not null
$$;

revoke execute on function public.is_valid_wiki_slug, public.wiki_slug_free,
  public.slug_available, public.rename_wiki, public.resolve_wiki,
  public.wikis_default_slug from public, anon;
grant execute on function public.is_valid_wiki_slug, public.slug_available,
  public.rename_wiki, public.resolve_wiki to authenticated;
