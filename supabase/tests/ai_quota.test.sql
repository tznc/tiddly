begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000b1', 'paid@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'free@test.local');

insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000b1', 'active', now() + interval '30 days');

insert into public.ai_models (id, provider, upstream_model, tier, input_usd_per_mtok, output_usd_per_mtok) values
  ('test-cheap', 'anthropic', 'cheap-upstream', 'free', 1, 5),
  ('test-big', 'anthropic', 'big-upstream', 'paid', 15, 75);

update public.ai_plan_limits set monthly_tokens = 1000 where plan = 'free';

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

-- Reserve and settle run as the service role (the ai-proxy function).
select ok(public.ai_plan('00000000-0000-0000-0000-0000000000b1') = 'paid', 'active subscription is the paid plan');
select ok(public.ai_plan('00000000-0000-0000-0000-0000000000b2') = 'free', 'no subscription is the free plan');

select throws_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000b2', 'test-big', 10) $$,
  'PT402', 'model requires a paid plan',
  'free users cannot reserve a paid model'
);
select throws_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000b2', 'nope', 10) $$,
  'PT404', 'unknown model',
  'unknown models are rejected'
);

create temp table t_res as
  select * from public.ai_reserve('00000000-0000-0000-0000-0000000000b2', 'test-cheap', 600);
grant select on t_res to authenticated;
select is((select remaining from t_res), 400::bigint, 'reservation holds the estimate');

select throws_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000b2', 'test-cheap', 500) $$,
  'PT402', 'monthly AI token budget exhausted',
  'open reservations count against the budget'
);

select is(
  (select remaining from public.ai_settle((select usage_id from t_res), 100, 200)),
  700::bigint,
  'settle replaces the estimate with actual usage'
);
select is(
  (select cost_usd from public.ai_usage where id = (select usage_id from t_res)),
  0.0011::numeric,
  'settle prices the call from the catalogue'
);
select throws_ok(
  format('select public.ai_settle(%s, 1, 1)', (select usage_id from t_res)),
  'P0002', 'reservation not found or already settled',
  'a reservation settles once'
);

-- Abandoned reservations stop counting after 15 minutes.
insert into public.ai_usage (user_id, model_id, reserved_tokens, status, created_at)
values ('00000000-0000-0000-0000-0000000000b2', 'test-cheap', 700, 'reserved', now() - interval '20 minutes');
select lives_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000b2', 'test-cheap', 700) $$,
  'stale reservations are ignored'
);

-- Paid plan: metered, no ceiling.
insert into public.ai_usage (user_id, model_id, input_tokens, output_tokens, status)
values ('00000000-0000-0000-0000-0000000000b1', 'test-big', 90000000, 9000000, 'settled');
select is(
  (select remaining from public.ai_reserve('00000000-0000-0000-0000-0000000000b1', 'test-big', 4000)),
  null::bigint,
  'paid users have no token ceiling'
);

-- Last month's usage does not count.
insert into public.ai_usage (user_id, model_id, input_tokens, output_tokens, status, created_at)
values ('00000000-0000-0000-0000-0000000000b2', 'test-cheap', 900, 0, 'settled', date_trunc('month', now()) - interval '1 day');

-- Signed-in users: read-only, own rows only.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select is(
  (select count(*) from public.ai_usage where user_id <> '00000000-0000-0000-0000-0000000000b2'),
  0::bigint,
  'users read only their own usage'
);
select ok((select count(*) from public.ai_models) >= 2, 'users read the model catalogue');
select results_eq(
  $$ select plan, used_tokens, limit_tokens from public.ai_usage_summary() $$,
  $$ values ('free'::text, 1000::bigint, 1000::bigint) $$,
  'summary reports plan, used and limit for the caller'
);
select throws_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000b2', 'test-cheap', 1) $$,
  '42501', null,
  'users cannot reserve directly'
);
select throws_ok(
  format('select public.ai_settle(%s, 0, 0)', (select usage_id from t_res)),
  '42501', null,
  'users cannot settle their own usage'
);

select * from finish();
rollback;
