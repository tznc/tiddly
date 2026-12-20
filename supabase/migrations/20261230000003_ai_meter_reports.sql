-- Reports billed AI spend to one Stripe Billing Meter, tiddly_ai_usage,
-- valued in micro-dollars. Its price (lookup key ai_usage) is $0.000001 per
-- unit, so the per-model and per-kind breakdown lives only in ai_usage.
--
-- billed_microdollars is ceil(billed_usd x 1e6): billed_usd is the sum over
-- token kinds of tokens x list price x markup, rounded up once per call.
--
-- The ai-meter Edge Function sends one event per settled call, identified by
-- ai_usage_<id>, then marks the call. Stripe drops a repeated identifier for
-- 24 hours, so a call sent but not marked is safe to send again. Stripe
-- refuses events older than 35 days, so the queue skips them.

alter table public.ai_usage add column billed_microdollars bigint
  generated always as (ceil(billed_usd * 1000000)::bigint) stored;

alter table public.ai_usage add column meter_reported_at timestamptz;
create index ai_usage_meter_pending on public.ai_usage (id)
  where billed_microdollars > 0 and meter_reported_at is null;

-- Up to p_limit calls to report.
create function public.ai_meter_pending(p_limit int)
returns table (usage_id bigint, stripe_customer_id text, billed_microdollars bigint, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, e.stripe_customer_id, u.billed_microdollars, u.created_at
  from public.ai_usage u
  join public.entitlements e on e.user_id = u.user_id and e.stripe_customer_id is not null
  where u.billed_microdollars > 0
    and u.meter_reported_at is null
    and u.status = 'settled'
    and u.created_at > now() - interval '35 days'
  order by u.id
  limit p_limit
$$;

create function public.ai_meter_mark(p_usage_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.ai_usage set meter_reported_at = now()
  where id = p_usage_id and meter_reported_at is null;
  if not found then
    raise exception 'usage not found or already reported' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.ai_meter_pending(int), public.ai_meter_mark(bigint)
  from public, anon, authenticated;
