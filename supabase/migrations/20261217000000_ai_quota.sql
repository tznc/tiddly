-- Hosted AI access: model catalogue, plan limits and a per-call usage ledger.
-- The plan comes from the Sync subscription in public.entitlements. Free users
-- get free-tier models up to a monthly token budget. Paid users get every
-- model, metered, with no ceiling (monthly_tokens is null).
--
-- The ai-proxy Edge Function calls ai_reserve before a call and ai_settle
-- after it, as the service role. Users can only read.

create table public.ai_models (
  id text primary key,
  provider text not null check (provider in ('anthropic', 'openai', 'openrouter')),
  upstream_model text not null,
  tier text not null check (tier in ('free', 'paid')),
  input_usd_per_mtok numeric not null,
  output_usd_per_mtok numeric not null,
  enabled boolean not null default true
);

create table public.ai_plan_limits (
  plan text primary key check (plan in ('free', 'paid')),
  monthly_tokens bigint check (monthly_tokens >= 0)
);

insert into public.ai_plan_limits (plan, monthly_tokens) values
  ('free', 200000),
  ('paid', null);

-- One row per call. A row starts as a reservation of an estimated token
-- count and becomes the actual usage when the call settles.
create table public.ai_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  model_id text not null references public.ai_models (id),
  status text not null check (status in ('reserved', 'settled')),
  reserved_tokens bigint not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cost_usd numeric not null default 0,
  created_at timestamptz not null default now()
);
create index ai_usage_user_created on public.ai_usage (user_id, created_at);

alter table public.ai_models enable row level security;
alter table public.ai_plan_limits enable row level security;
alter table public.ai_usage enable row level security;
create policy "signed-in users read the catalogue" on public.ai_models
  for select to authenticated using (true);
create policy "signed-in users read plan limits" on public.ai_plan_limits
  for select to authenticated using (true);
create policy "users read their own usage" on public.ai_usage
  for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.ai_models, public.ai_plan_limits, public.ai_usage
  from anon, authenticated;

create function public.ai_plan(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when exists (
    select 1 from public.entitlements
    where user_id = p_user
      and status in ('active', 'trialing')
      and current_period_end > now()
  ) then 'paid' else 'free' end
$$;

-- Tokens used this calendar month (UTC). Open reservations count until they
-- settle; a reservation older than 15 minutes is treated as abandoned.
create function public.ai_used_tokens(p_user uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(
    case when status = 'settled' then input_tokens + output_tokens
         when created_at > now() - interval '15 minutes' then reserved_tokens
         else 0 end
  ), 0)::bigint
  from public.ai_usage
  where user_id = p_user
    and created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'
$$;

-- `remaining` is null when the plan has no ceiling.
create function public.ai_reserve(p_user uuid, p_model text, p_estimate bigint)
returns table (usage_id bigint, plan text, remaining bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tier text;
  v_plan text := public.ai_plan(p_user);
  v_limit bigint;
  v_used bigint;
  v_id bigint;
begin
  select tier into v_tier from public.ai_models where id = p_model and enabled;
  if v_tier is null then
    raise exception 'unknown model' using errcode = 'PT404';
  end if;
  if v_tier = 'paid' and v_plan = 'free' then
    raise exception 'model requires a paid plan' using errcode = 'PT402';
  end if;

  -- Serialise reservations per user so parallel calls cannot overspend.
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  select monthly_tokens into v_limit from public.ai_plan_limits where ai_plan_limits.plan = v_plan;
  v_used := public.ai_used_tokens(p_user);
  if v_limit is not null and v_used + p_estimate > v_limit then
    raise exception 'monthly AI token budget exhausted' using errcode = 'PT402';
  end if;

  insert into public.ai_usage (user_id, model_id, status, reserved_tokens)
  values (p_user, p_model, 'reserved', p_estimate)
  returning id into v_id;
  return query select v_id, v_plan, v_limit - v_used - p_estimate;
end;
$$;

create function public.ai_settle(p_usage_id bigint, p_input bigint, p_output bigint)
returns table (remaining bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_limit bigint;
begin
  update public.ai_usage u
  set status = 'settled',
      reserved_tokens = 0,
      input_tokens = p_input,
      output_tokens = p_output,
      cost_usd = (p_input * m.input_usd_per_mtok + p_output * m.output_usd_per_mtok) / 1000000
  from public.ai_models m
  where u.id = p_usage_id and u.status = 'reserved' and m.id = u.model_id
  returning u.user_id into v_user;
  if v_user is null then
    raise exception 'reservation not found or already settled' using errcode = 'P0002';
  end if;

  select monthly_tokens into v_limit from public.ai_plan_limits where plan = public.ai_plan(v_user);
  return query select v_limit - public.ai_used_tokens(v_user);
end;
$$;

-- The signed-in user's plan and this month's usage, for the usage meter.
create function public.ai_usage_summary()
returns table (plan text, used_tokens bigint, limit_tokens bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select p.plan, public.ai_used_tokens(auth.uid()), l.monthly_tokens
  from (select public.ai_plan(auth.uid()) as plan) p
  join public.ai_plan_limits l on l.plan = p.plan
$$;

revoke execute on function
  public.ai_plan(uuid),
  public.ai_used_tokens(uuid),
  public.ai_reserve(uuid, text, bigint),
  public.ai_settle(bigint, bigint, bigint)
from public, anon, authenticated;
revoke execute on function public.ai_usage_summary() from public, anon;
grant execute on function public.ai_usage_summary() to authenticated;
