-- Presence on the wiki topic: members of a paid owner's wiki see who else is
-- online and what they have open. Clients seal the presence payload with the
-- wiki key before tracking it, so the server sees no titles.
--
-- Members may only receive and track presence. The `changes` broadcast stays
-- server-only (see the sync_realtime migration).

create policy "members of paid wikis receive presence"
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'presence'
    and exists (
      select 1
      from public.wiki_members m
      where m.user_id = (select auth.uid())
        and 'wiki:' || m.wiki_id::text = (select realtime.topic())
        and public.wiki_access(m.wiki_id) is not null
    )
  );

create policy "members of paid wikis track presence"
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.messages.extension = 'presence'
    and exists (
      select 1
      from public.wiki_members m
      where m.user_id = (select auth.uid())
        and 'wiki:' || m.wiki_id::text = (select realtime.topic())
        and public.wiki_access(m.wiki_id) is not null
    )
  );
