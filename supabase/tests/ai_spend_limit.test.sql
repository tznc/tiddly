begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'pro@test.local'),
  ('00000000-0000-0000-0000-0000000000f2', 'yearly@test.local'),
  ('00000000-0000-0000-0000-0000000000f3', 'free@test.local');
-- Pro renews in 10 days; the yearly Sync plan renews in 200 days.
insert into public.entitlements (user_id, status, current_period_end, plan) values
  ('00000000-0000-0000-0000-0000000000f1', 'active', now() + interval '10 days', 'pro'),
  ('00000000-0000-0000-0000-0000000000f2', 'active', now() + interval '200 days', 'sync');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

select is(public.ai_spend_limit('00000000-0000-0000-0000-0000000000f1'), 10::numeric, 'the default limit is $10');
select results_eq(
  $$ select plan, included_usd from public.ai_plan_credits order by plan $$,
  $$ values ('pro'::text, 0::numeric), ('sync', 0) $$,
  'no plan includes AI credit yet'
);

-- The window runs from the last billing date to the next one, monthly even on yearly plans.
select is(
  public.ai_billing_window('00000000-0000-0000-0000-0000000000f1'),
  tstzrange((select current_period_end from public.entitlements where user_id = '00000000-0000-0000-0000-0000000000f1') - interval '1 month',
            (select current_period_end from public.entitlements where user_id = '00000000-0000-0000-0000-0000000000f1')),
  'a monthly plan''s window is its billing period'
);
select ok(
  upper(public.ai_billing_window('00000000-0000-0000-0000-0000000000f2')) <= now() + interval '1 month'
    and upper(public.ai_billing_window('00000000-0000-0000-0000-0000000000f2')) > now(),
  'a yearly plan resets monthly on its billing day'
);

-- $9.99 this window, plus $50 before it that does not count.
insert into public.ai_usage (user_id, model_id, status, plan, billed_usd, created_at) values
  ('00000000-0000-0000-0000-0000000000f1', 'claude-haiku-5-5', 'settled', 'pro', 9.99, now()),
  ('00000000-0000-0000-0000-0000000000f1', 'claude-haiku-5-5', 'settled', 'pro', 50, now() - interval '25 days');
select lives_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000f1', 'claude-haiku-5-5', 10) $$,
  'calls under the limit go through'
);
insert into public.ai_usage (user_id, model_id, status, plan, billed_usd) values
  ('00000000-0000-0000-0000-0000000000f1', 'claude-haiku-5-5', 'settled', 'pro', 0.01);
select throws_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000f1', 'claude-haiku-5-5', 10) $$,
  'PT429', 'monthly AI spend limit reached',
  'calls stop once the limit is reached'
);

-- Included credit is spent before the limit counts.
update public.ai_plan_credits set included_usd = 5 where plan = 'pro';
select lives_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000f1', 'claude-haiku-5-5', 10) $$,
  'included credit is not charged against the limit'
);
update public.ai_plan_credits set included_usd = 0 where plan = 'pro';

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select lives_ok($$ select public.ai_set_spend_limit(25) $$, 'users set their own limit');
select results_eq(
  $$ select plan, billed_usd, spend_limit_usd, included_usd from public.ai_usage_summary() $$,
  $$ values ('pro'::text, 10::numeric, 25::numeric, 0::numeric) $$,
  'summary reports billed this window, the limit and the included credit'
);
select is(
  (select resets_at from public.ai_usage_summary()),
  (select current_period_end from public.entitlements where user_id = '00000000-0000-0000-0000-0000000000f1'),
  'summary says when the limit resets'
);
select lives_ok($$ select public.ai_set_spend_limit(0) $$, 'a $0 limit is allowed');
select throws_ok($$ select public.ai_set_spend_limit(-1) $$, '22023', null, 'a negative limit is rejected');
select lives_ok($$ select public.ai_set_spend_limit(null) $$, 'null resets to the default');
select is((select spend_limit_usd from public.ai_usage_summary()), 10::numeric, 'the default applies again');
select throws_ok(
  $$ insert into public.ai_spend_limits (user_id, limit_usd) values ('00000000-0000-0000-0000-0000000000f1', 1) $$,
  '42501', null,
  'users cannot write limits directly'
);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f3');
select results_eq(
  $$ select plan, billed_usd, spend_limit_usd from public.ai_usage_summary() $$,
  $$ values ('free'::text, 0::numeric, null::numeric) $$,
  'the free plan has no hosted spend and no limit'
);

reset role;

-- Open reservations count at their estimated price: 500000 Opus tokens is $11.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f4', 'parallel@test.local');
insert into public.entitlements (user_id, status, current_period_end, plan) values
  ('00000000-0000-0000-0000-0000000000f4', 'active', now() + interval '10 days', 'pro');
create temp table first_call as
  select usage_id from public.ai_reserve('00000000-0000-0000-0000-0000000000f4', 'claude-opus-5-5', 500000);
select throws_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000f4', 'claude-opus-5-5', 500000) $$,
  'PT429', 'monthly AI spend limit reached',
  'an open request counts toward the limit'
);
select lives_ok(
  $$ select public.ai_settle((select usage_id from first_call), 1000, 1000) $$,
  'the open request settles below its estimate'
);
select lives_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000f4', 'claude-opus-5-5', 500000) $$,
  'then the next request goes through'
);
-- A request that never settled stops counting after 15 minutes.
update public.ai_usage set created_at = now() - interval '16 minutes'
where user_id = '00000000-0000-0000-0000-0000000000f4' and status = 'reserved';
select lives_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000f4', 'claude-opus-5-5', 500000) $$,
  'an old open reservation no longer counts'
);

select * from finish();
rollback;
