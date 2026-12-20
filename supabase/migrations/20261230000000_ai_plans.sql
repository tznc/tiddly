-- Splits the paid plan into Sync and Pro, and makes hosted AI paid-only.
-- Both plans unlock sync, sharing and publishing. Hosted models carry the
-- lowest plan that may use them: `sync` models for Sync and Pro, `pro` models
-- for Pro only. The free plan gets no hosted AI; own-key calls never reach
-- the proxy. The stripe-webhook function writes the plan from the
-- subscription's price. Rows written before plans existed default to Pro, so
-- no current subscriber loses access. Earlier usage rows stay.

alter table public.entitlements
  add column plan text not null default 'pro' check (plan in ('sync', 'pro'));

alter table public.ai_models drop constraint ai_models_tier_check;
update public.ai_models set tier = case tier when 'free' then 'sync' else 'pro' end;
alter table public.ai_models add constraint ai_models_tier_check check (tier in ('sync', 'pro'));

create or replace function public.ai_plan(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select plan from public.entitlements
    where user_id = p_user
      and status in ('active', 'trialing')
      and current_period_end > now()
  ), 'free')
$$;

-- `remaining` is always null: no plan has a token ceiling.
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

  insert into public.ai_usage (user_id, model_id, status, reserved_tokens)
  values (p_user, p_model, 'reserved', p_estimate)
  returning id into v_id;
  return query select v_id, v_plan, null::bigint;
end;
$$;

create or replace function public.ai_settle(p_usage_id bigint, p_input bigint, p_output bigint)
returns table (remaining bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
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
  return query select null::bigint;
end;
$$;

-- `limit_tokens` stays in the result for existing clients; it is always null.
create or replace function public.ai_usage_summary()
returns table (plan text, used_tokens bigint, limit_tokens bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select public.ai_plan(auth.uid()), public.ai_used_tokens(auth.uid()), null::bigint
$$;

drop table public.ai_plan_limits;
