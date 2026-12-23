-- Encrypted asset bodies for sync. Binary tiddlers (images, PDFs, audio)
-- upload their bytes, encrypted on the device with the wiki key, to the
-- private `wiki-assets` bucket; the encrypted change row names the object.
--
-- Object names are `<wiki id>/<64 hex>`, the hex being a keyed hash the
-- server cannot link to a title. Members of the wiki read; owners and
-- editors upload. Objects are never updated, so a retried upload of the same
-- object cannot replace it.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wiki-assets', 'wiki-assets', false, 50 * 1024 * 1024, array['application/octet-stream'])
on conflict (id) do nothing;

-- The wiki an asset object belongs to, or null if the name is not
-- `<wiki id>/<64 hex>`.
create function public.asset_wiki_id(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{64}$'
    then split_part(p_name, '/', 1)::uuid
  end
$$;

revoke execute on function public.asset_wiki_id from public, anon;
grant execute on function public.asset_wiki_id to authenticated;

create policy "paid members read wiki assets"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'wiki-assets'
    and public.has_sync_entitlement()
    and public.wiki_role(public.asset_wiki_id(name)) is not null
  );

create policy "paid writers upload wiki assets"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'wiki-assets'
    and public.has_sync_entitlement()
    and public.wiki_role(public.asset_wiki_id(name)) in ('owner', 'editor')
  );
