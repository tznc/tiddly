-- Realtime: after each push, broadcast the wiki's new last sync id on the
-- private topic `wiki:<id>`, so other devices pull at once instead of on
-- their next poll. The broadcast carries no change data; devices still pull
-- through RLS.

create function public.broadcast_pushed_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object('last_sync_id', max(n.sync_id)),
    'changes',
    'wiki:' || n.wiki_id::text,
    true
  )
  from new_rows n
  group by n.wiki_id;
  return null;
end;
$$;

revoke execute on function public.broadcast_pushed_changes from public, anon, authenticated;

-- One broadcast per push, not per row.
create trigger changes_broadcast
  after insert on public.changes
  referencing new table as new_rows
  for each statement
  execute function public.broadcast_pushed_changes();

-- Only paid members of the wiki may join its topic.
create policy "paid members receive wiki broadcasts"
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and public.has_sync_entitlement()
    and exists (
      select 1
      from public.wiki_members m
      where m.user_id = (select auth.uid())
        and 'wiki:' || m.wiki_id::text = (select realtime.topic())
    )
  );
