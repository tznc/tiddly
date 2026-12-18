-- Plugin registry: signed-in users publish TiddlyWiki plugin packs that anyone can
-- browse and install. The first publisher of a slug owns it. Installed packs still go
-- through the app's review gate before they run, so the registry stores, it does not vet.
--
-- Writes go through registry_publish / registry_unpublish only (security definer);
-- the tables are read-only to clients.

create table public.registry_plugins (
  slug text primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '' check (char_length(description) <= 500),
  latest_version text not null,
  has_javascript boolean not null,
  -- Set by moderators to take a plugin out of the registry without deleting it.
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.registry_plugin_versions (
  slug text not null references public.registry_plugins (slug) on delete cascade,
  version text not null,
  -- The pack as a TiddlyWiki JSON export: [{title, type, plugin-type, text, ...}].
  pack text not null,
  sha256 text not null,
  has_javascript boolean not null,
  published_at timestamptz not null default now(),
  primary key (slug, version)
);

alter table public.registry_plugins enable row level security;
alter table public.registry_plugin_versions enable row level security;
create policy "anyone browses visible plugins" on public.registry_plugins
  for select to anon, authenticated using (not hidden);
create policy "anyone reads versions of visible plugins" on public.registry_plugin_versions
  for select to anon, authenticated using (
    exists (select 1 from public.registry_plugins p where p.slug = registry_plugin_versions.slug and not p.hidden)
  );
grant select on public.registry_plugins, public.registry_plugin_versions to anon, authenticated;
revoke insert, update, delete on public.registry_plugins, public.registry_plugin_versions from anon, authenticated;

create function public.registry_publish(
  p_slug text,
  p_name text,
  p_description text,
  p_version text,
  p_pack text
)
returns public.registry_plugin_versions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_owner uuid;
  v_js boolean;
  v_row public.registry_plugin_versions;
begin
  if v_user is null then
    raise exception 'sign in to publish' using errcode = 'PT401';
  end if;
  if p_slug !~ '^[a-z0-9][a-z0-9-]{0,62}$' then
    raise exception 'slug must be lower-case letters, digits and dashes' using errcode = 'PT400';
  end if;
  if p_version !~ '^[0-9]+\.[0-9]+\.[0-9]+$' then
    raise exception 'version must look like 1.2.3' using errcode = 'PT400';
  end if;
  if octet_length(p_pack) > 1048576 then
    raise exception 'plugin is larger than 1 MB' using errcode = 'PT413';
  end if;

  select owner_id into v_owner from public.registry_plugins where slug = p_slug for update;
  if v_owner is not null and v_owner <> v_user then
    raise exception 'this slug belongs to another publisher' using errcode = 'PT403';
  end if;
  if v_owner is null and (select count(*) from public.registry_plugins where owner_id = v_user) >= 100 then
    raise exception 'publisher limit of 100 plugins reached' using errcode = 'PT429';
  end if;
  if exists (select 1 from public.registry_plugin_versions where slug = p_slug and version = p_version) then
    raise exception 'version already published' using errcode = 'PT409';
  end if;

  -- What the review dialog warns about: JavaScript modules in the pack.
  v_js := p_pack ~ '\\?"module-type\\?"|application/javascript';

  insert into public.registry_plugins (slug, owner_id, name, description, latest_version, has_javascript)
  values (p_slug, v_user, p_name, coalesce(p_description, ''), p_version, v_js)
  on conflict (slug) do update set
    name = excluded.name,
    description = excluded.description,
    latest_version = excluded.latest_version,
    has_javascript = excluded.has_javascript,
    updated_at = now();

  insert into public.registry_plugin_versions (slug, version, pack, sha256, has_javascript)
  values (p_slug, p_version, p_pack, encode(extensions.digest(p_pack, 'sha256'), 'hex'), v_js)
  returning * into v_row;
  return v_row;
end;
$$;

create function public.registry_unpublish(p_slug text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if auth.uid() is null then
    raise exception 'sign in to unpublish' using errcode = 'PT401';
  end if;
  select owner_id into v_owner from public.registry_plugins where slug = p_slug;
  if v_owner is null then
    raise exception 'no such plugin' using errcode = 'PT404';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'this slug belongs to another publisher' using errcode = 'PT403';
  end if;
  delete from public.registry_plugins where slug = p_slug;
end;
$$;

revoke execute on function public.registry_publish(text, text, text, text, text) from public, anon;
revoke execute on function public.registry_unpublish(text) from public, anon;
grant execute on function public.registry_publish(text, text, text, text, text) to authenticated;
grant execute on function public.registry_unpublish(text) to authenticated;
