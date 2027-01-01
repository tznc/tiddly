-- The spend limit also counts requests still open, so calls that run at the
-- same time cannot all pass. A reservation holds one token count, so it is
-- priced at the output rate, the highest, until it settles. One older than
-- 15 minutes never settled and no longer counts.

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
     + (select coalesce(sum(u.reserved_tokens * m.output_usd_per_mtok), 0) / 1000000
               * (select markup from public.ai_billing_config)
        from public.ai_usage u join public.ai_models m on m.id = u.model_id
        where u.user_id = p_user and u.status = 'reserved'
          and u.created_at > now() - interval '15 minutes'
          and u.created_at <@ public.ai_billing_window(p_user))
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
