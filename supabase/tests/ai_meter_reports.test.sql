begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'sync@test.local'),
  ('00000000-0000-0000-0000-0000000000e2', 'nocustomer@test.local');
insert into public.entitlements (user_id, stripe_customer_id, status, current_period_end, plan) values
  ('00000000-0000-0000-0000-0000000000e1', 'cus_e1', 'active', now() + interval '30 days', 'sync');

insert into public.ai_usage (id, user_id, model_id, status, plan, input_tokens, output_tokens,
                             cache_write_tokens, cache_read_tokens, billed_usd, created_at)
overriding system value values
  (9001, '00000000-0000-0000-0000-0000000000e1', 'claude-sonnet-5-5', 'settled', 'sync', 1000, 200, 0, 50, 0.0101001, now()),
  (9002, '00000000-0000-0000-0000-0000000000e1', 'claude-sonnet-5-5', 'settled', 'sync', 0, 0, 0, 0, 0, now()),
  (9003, '00000000-0000-0000-0000-0000000000e1', 'claude-sonnet-5-5', 'reserved', 'sync', 0, 0, 0, 0, null, now()),
  (9004, '00000000-0000-0000-0000-0000000000e2', 'claude-sonnet-5-5', 'settled', 'sync', 10, 10, 0, 0, 0.01, now()),
  (9005, '00000000-0000-0000-0000-0000000000e1', 'claude-sonnet-5-5', 'settled', 'sync', 10, 10, 0, 0, 0.01, now() - interval '40 days');

select is(
  (select billed_microdollars from public.ai_usage where id = 9001),
  10101::bigint,
  'billed micro-dollars round the whole call up once'
);
select is((select billed_microdollars from public.ai_usage where id = 9003), null::bigint, 'an unsettled call has none');

-- Settling computes it from the per-kind prices and the markup.
insert into public.ai_usage (id, user_id, model_id, status, plan, reserved_tokens)
overriding system value values (9006, '00000000-0000-0000-0000-0000000000e2', 'claude-sonnet-5-5', 'reserved', 'sync', 10);
select public.ai_settle(9006, 1, 1, 1, 1);
select is(
  (select billed_microdollars from public.ai_usage where id = 9006),
  (select ceil((m.input_usd_per_mtok + m.output_usd_per_mtok + m.cache_write_usd_per_mtok + m.cache_read_usd_per_mtok)
               * c.markup)::bigint
     from public.ai_models m, public.ai_billing_config c where m.id = 'claude-sonnet-5-5'),
  'settle bills ceil(sum of tokens x list price x markup) in micro-dollars'
);

select results_eq(
  $$ select usage_id, stripe_customer_id, billed_microdollars from public.ai_meter_pending(100) $$,
  $$ values (9001::bigint, 'cus_e1'::text, 10101::bigint) $$,
  'pending lists settled, billed, unreported calls Stripe still accepts, one row per call'
);

select public.ai_meter_mark(9001);
select is((select count(*) from public.ai_meter_pending(100)), 0::bigint, 'reported calls leave the queue');
select isnt((select meter_reported_at from public.ai_usage where id = 9001), null, 'mark stamps the report time');
select throws_ok($$ select public.ai_meter_mark(9001) $$, 'P0002', null, 'a call is marked once');

select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$ select public.ai_meter_pending(1) $$, '42501', null, 'users cannot read the queue');
select throws_ok($$ select public.ai_meter_mark(9001) $$, '42501', null, 'users cannot mark calls');

select * from finish();
rollback;
