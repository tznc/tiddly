-- Account deletion and size limits for sync.
--
-- - Deleting an account deletes the wikis it created. Its changes in other
--   people's wikis stay, with no author.
-- - A change payload is at most 10 MiB, and one push holds at most 500
--   changes, so one account cannot fill the database in a single request.

alter table public.wikis drop constraint wikis_created_by_fkey,
  add constraint wikis_created_by_fkey foreign key (created_by)
    references auth.users (id) on delete cascade;
create index wikis_created_by_idx on public.wikis (created_by);

alter table public.changes alter column author_id drop not null,
  drop constraint changes_author_id_fkey,
  add constraint changes_author_id_fkey foreign key (author_id)
    references auth.users (id) on delete set null;
create index changes_author_idx on public.changes (author_id);

alter table public.changes add constraint changes_payload_size
  check (octet_length(payload) <= 10 * 1024 * 1024);

-- Appends a batch of encrypted changes and returns the sync id range
-- assigned to it, in input order.
create or replace function public.push_changes(
  p_wiki_id uuid,
  p_device_id uuid,
  p_key_version int,
  p_tiddler_keys bytea[],
  p_payloads bytea[]
)
returns table (first_sync_id bigint, last_sync_id bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int := coalesce(array_length(p_payloads, 1), 0);
  v_current_version int;
  v_last bigint;
begin
  perform public.require_sync_entitlement();
  if coalesce(public.wiki_role(p_wiki_id), '') not in ('owner', 'editor') then
    raise exception 'not allowed to write to this wiki' using errcode = '42501';
  end if;
  if coalesce(array_length(p_tiddler_keys, 1), 0) <> v_count then
    raise exception 'tiddler_keys and payloads differ in length' using errcode = '22023';
  end if;
  if v_count > 500 then
    raise exception 'too many changes in one push' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_payloads) p where octet_length(p) > 10 * 1024 * 1024) then
    raise exception 'change payload is too large' using errcode = '22023';
  end if;

  -- Row lock: serializes pushes per wiki, so sync ids commit in order.
  select w.key_version into v_current_version
    from public.wikis w where w.id = p_wiki_id for update;
  if p_key_version <> v_current_version then
    raise exception 'stale key version' using errcode = '40001';
  end if;
  if v_count = 0 then
    return;
  end if;

  update public.wikis w set last_sync_id = w.last_sync_id + v_count
    where w.id = p_wiki_id returning w.last_sync_id into v_last;

  insert into public.changes
    (wiki_id, sync_id, tiddler_key, device_id, author_id, key_version, payload)
  select p_wiki_id, v_last - v_count + i, k, p_device_id, auth.uid(), p_key_version, p
  from unnest(p_tiddler_keys, p_payloads) with ordinality as t(k, p, i);

  first_sync_id := v_last - v_count + 1;
  last_sync_id := v_last;
  return next;
end;
$$;
