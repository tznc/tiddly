-- One free sync per hour at most. The window only gives a round's own
-- requests time to finish; beginning again on the same wiki used to be
-- allowed while it was open, so a free account synced for ten minutes.
create or replace function public.sync_round_begin(p_wiki_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.sync_free_plan;
  v_round public.sync_rounds;
begin
  if public.wiki_role(p_wiki_id) is null then
    raise exception 'not a member of this wiki' using errcode = '42501';
  end if;
  if public.wiki_owner_entitled(p_wiki_id) then
    return null;
  end if;
  if not public.wiki_sync_allowed(p_wiki_id) then
    raise exception 'sync requires a paid subscription' using errcode = 'PT402';
  end if;

  select * into v_plan from public.sync_free_plan;
  insert into public.sync_rounds (user_id, wiki_id, started_at)
    values (auth.uid(), null, '-infinity')
    on conflict (user_id) do nothing;
  -- Row lock: serializes rounds per user across devices.
  select * into v_round from public.sync_rounds where user_id = auth.uid() for update;

  if v_round.started_at > now() - v_plan.round_interval then
    raise exception 'free sync allows one round per hour'
      using errcode = 'PT429',
            detail = to_char((v_round.started_at + v_plan.round_interval) at time zone 'UTC',
                             'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  end if;

  update public.sync_rounds set wiki_id = p_wiki_id, started_at = now()
    where user_id = auth.uid();
  return now() + v_plan.round_window;
end;
$$;
