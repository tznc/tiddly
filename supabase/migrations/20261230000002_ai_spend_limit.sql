-- Monthly spend limit for hosted AI on the Sync and Pro plans, before tax.
-- ai_reserve refuses calls once the amount charged in the current billing
-- window reaches the user's limit. The window runs from one billing date to
-- the next, monthly even on yearly plans. The default limit is in
-- ai_billing_config; users set their own with ai_set_spend_limit, $0
-- included. A plan's included credit is spent before anything counts
-- against the limit; no plan includes credit yet.

alter table public.ai_billing_config
  add column default_spend_limit_usd numeric not null default 10 check (default_spend_limit_usd >= 0);

create table public.ai_plan_credits (
  plan text primary key check (plan in ('sync', 'pro')),
  included_usd numeric not null default 0 check (included_usd >= 0)
);
insert into public.ai_plan_credits (plan) values ('sync'), ('pro');
alter table public.ai_plan_credits enable row level security;
create policy "signed-in users read plan credits" on public.ai_plan_credits
  for select to authenticated using (true);
revoke insert, update, delete on public.ai_plan_credits from anon, authenticated;

create table public.ai_spend_limits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  limit_usd numeric not null check (limit_usd >= 0)
);
alter table public.ai_spend_limits enable row level security;
create policy "users read their own spend limit" on public.ai_spend_limits
  for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.ai_spend_limits from anon, authenticated;

create function public.ai_spend_limit(p_user uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select limit_usd from public.ai_spend_limits where user_id = p_user),
    (select default_spend_limit_usd from public.ai_billing_config)
  )
$$;

-- The current monthly billing window: the month that ends on the next
-- monthly anniversary of the subscription's period end. Without an active
-- subscription, the calendar month (UTC).
create function public.ai_billing_window(p_user uuid)
returns tstzrange
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_end timestamptz;
begin
  select current_period_end into v_end from public.entitlements
  where user_id = p_user and status in ('active', 'trialing') and current_period_end > now();
  if v_end is null then
    v_end := (date_trunc('month', now() at time zone 'utc') + interval '1 month') at time zone 'utc';
  end if;
  while v_end - interval '1 month' > now() loop
    v_end := v_end - interval '1 month';
  end loop;
  return tstzrange(v_end - interval '1 month', v_end);
end;
$$;

-- Billed in the current window, before included credit.
create function public.ai_billed_in_window(p_user uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(billed_usd), 0)
  from public.ai_usage
  where user_id = p_user and created_at <@ public.ai_billing_window(p_user)
$$;

-- Sets the caller's limit in USD; null goes back to the default.
create function public.ai_set_spend_limit(p_limit_usd numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_limit_usd is null then
    delete from public.ai_spend_limits where user_id = auth.uid();
    return;
  end if;
  if p_limit_usd < 0 then
    raise exception 'spend limit cannot be negative' using errcode = '22023';
  end if;
  insert into public.ai_spend_limits (user_id, limit_usd) values (auth.uid(), p_limit_usd)
  on conflict (user_id) do update set limit_usd = excluded.limit_usd;
end;
$$;

create or replace function public.ai_reserve(p_user uuid, p_model text, p_estimate bigint)
returns table (usage_id bigint, plan text, remaining bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tier text;
  v_plan text := public.ai_plan(p_user);
  v_id bigint;
begin
  select tier into v_tier from public.ai_models where id = p_model and enabled;
  if v_tier is null then
    raise exception 'unknown model' using errcode = 'PT404';
  end if;
  if v_plan = 'free' then
    raise exception 'hosted AI requires the Sync or Pro plan' using errcode = 'PT402';
  end if;
  if v_tier = 'pro' and v_plan <> 'pro' then
    raise exception 'model requires the Pro plan' using errcode = 'PT402';
  end if;

  -- Serialise reservations per user so parallel calls see each other's spend.
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  if public.ai_billed_in_window(p_user)
     - (select included_usd from public.ai_plan_credits c where c.plan = v_plan)
     >= public.ai_spend_limit(p_user) then
    raise exception 'monthly AI spend limit reached' using errcode = 'PT429';
  end if;

  insert into public.ai_usage (user_id, model_id, status, reserved_tokens, plan)
  values (p_user, p_model, 'reserved', p_estimate, v_plan)
  returning id into v_id;
  return query select v_id, v_plan, null::bigint;
end;
$$;

-- The usage meter. On the free plan the limit, credit and reset are null.
drop function public.ai_usage_summary();
create function public.ai_usage_summary()
returns table (
  plan text, used_tokens bigint, limit_tokens bigint,
  billed_usd numeric, spend_limit_usd numeric, included_usd numeric, resets_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.plan,
         (select coalesce(sum(input_tokens + output_tokens + cache_write_tokens + cache_read_tokens), 0)::bigint
          from public.ai_usage where user_id = auth.uid() and created_at <@ public.ai_billing_window(auth.uid())),
         null::bigint,
         public.ai_billed_in_window(auth.uid()),
         case when p.plan <> 'free' then public.ai_spend_limit(auth.uid()) end,
         (select included_usd from public.ai_plan_credits c where c.plan = p.plan),
         case when p.plan <> 'free' then upper(public.ai_billing_window(auth.uid())) end
  from (select public.ai_plan(auth.uid()) as plan) p
$$;

revoke execute on function
  public.ai_spend_limit(uuid), public.ai_billing_window(uuid), public.ai_billed_in_window(uuid)
from public, anon, authenticated;
revoke execute on function public.ai_usage_summary(), public.ai_set_spend_limit(numeric) from public, anon;
grant execute on function public.ai_usage_summary(), public.ai_set_spend_limit(numeric) to authenticated;
