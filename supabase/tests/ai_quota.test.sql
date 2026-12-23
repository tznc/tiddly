begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000b1', 'paid@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'free@test.local');

insert into public.entitlements (user_id, status, current_period_end, plan) values
  ('00000000-0000-0000-0000-0000000000b1', 'active', now() + interval '30 days', 'pro');

insert into public.ai_models (id, provider, upstream_model, tier, input_usd_per_mtok, output_usd_per_mtok) values
  ('test-cheap', 'anthropic', 'cheap-upstream', 'sync', 1, 5);

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

-- Reserve and settle run as the service role (the ai-proxy function).
select throws_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000b1', 'nope', 10) $$,
  'PT404', 'unknown model',
  'unknown models are rejected'
);

create temp table t_res as
  select * from public.ai_reserve('00000000-0000-0000-0000-0000000000b1', 'test-cheap', 600);
grant select on t_res to authenticated;
select is(
  (select remaining from public.ai_settle((select usage_id from t_res), 100, 200)),
  null::bigint,
  'paid plans have no token ceiling'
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

-- Free users keep usage recorded before hosted AI became paid-only.
insert into public.ai_usage (user_id, model_id, input_tokens, output_tokens, status) values
  ('00000000-0000-0000-0000-0000000000b2', 'test-cheap', 400, 600, 'settled');

-- Signed-in users: read-only, own rows only.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select is(
  (select count(*) from public.ai_usage where user_id <> '00000000-0000-0000-0000-0000000000b2'),
  0::bigint,
  'users read only their own usage'
);
select ok((select count(*) from public.ai_models) >= 1, 'users read the model catalogue');
select results_eq(
  $$ select plan, used_tokens, limit_tokens from public.ai_usage_summary() $$,
  $$ values ('free'::text, 1000::bigint, null::bigint) $$,
  'summary reports the plan and this month''s tokens for the caller'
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
reset role;
select hasnt_table('public', 'ai_plan_limits', 'the free token budget is gone');

select * from finish();
rollback;
