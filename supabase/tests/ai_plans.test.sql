begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'sync@test.local'),
  ('00000000-0000-0000-0000-0000000000c2', 'pro@test.local'),
  ('00000000-0000-0000-0000-0000000000c3', 'legacy@test.local'),
  ('00000000-0000-0000-0000-0000000000c4', 'lapsed@test.local'),
  ('00000000-0000-0000-0000-0000000000c5', 'free@test.local');

insert into public.entitlements (user_id, status, current_period_end, plan) values
  ('00000000-0000-0000-0000-0000000000c1', 'active', now() + interval '30 days', 'sync'),
  ('00000000-0000-0000-0000-0000000000c2', 'active', now() + interval '30 days', 'pro'),
  ('00000000-0000-0000-0000-0000000000c4', 'canceled', now() - interval '1 day', 'pro');
-- A row written without a plan (the webhook before it knew plans) is Pro.
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000c3', 'active', now() + interval '30 days');

insert into public.ai_models (id, provider, upstream_model, tier, input_usd_per_mtok, output_usd_per_mtok) values
  ('test-sync', 'anthropic', 'sync-upstream', 'sync', 1, 5),
  ('test-pro', 'anthropic', 'pro-upstream', 'pro', 15, 75);

select is(public.ai_plan('00000000-0000-0000-0000-0000000000c1'), 'sync', 'a Sync subscription is the sync plan');
select is(public.ai_plan('00000000-0000-0000-0000-0000000000c2'), 'pro', 'a Pro subscription is the pro plan');
select is(public.ai_plan('00000000-0000-0000-0000-0000000000c3'), 'pro', 'existing subscribers keep everything as Pro');
select is(public.ai_plan('00000000-0000-0000-0000-0000000000c4'), 'free', 'a lapsed subscription is the free plan');

select throws_ok(
  $$ update public.entitlements set plan = 'paid' where user_id = '00000000-0000-0000-0000-0000000000c1' $$,
  '23514', null,
  'entitlements accept only sync and pro'
);
select throws_ok(
  $$ insert into public.ai_models (id, provider, upstream_model, tier, input_usd_per_mtok, output_usd_per_mtok)
     values ('test-free', 'anthropic', 'x', 'free', 0, 0) $$,
  '23514', null,
  'model tiers are only sync and pro'
);

select throws_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000c5', 'test-sync', 10) $$,
  'PT402', 'hosted AI requires the Sync or Pro plan',
  'free users get no hosted AI'
);
select throws_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000c4', 'test-sync', 10) $$,
  'PT402', 'hosted AI requires the Sync or Pro plan',
  'a lapsed subscription gets no hosted AI'
);
select lives_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000c1', 'test-sync', 10) $$,
  'sync users reserve sync-tier models'
);
select throws_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000c1', 'test-pro', 10) $$,
  'PT402', 'model requires the Pro plan',
  'sync users cannot reserve Pro models'
);
select lives_ok(
  $$ select public.ai_reserve('00000000-0000-0000-0000-0000000000c2', 'test-pro', 10) $$,
  'pro users reserve every model'
);
select results_eq(
  $$ select plan, remaining from public.ai_reserve('00000000-0000-0000-0000-0000000000c3', 'test-pro', 10) $$,
  $$ values ('pro'::text, null::bigint) $$,
  'reservations report the plan and no token ceiling'
);

select * from finish();
rollback;
