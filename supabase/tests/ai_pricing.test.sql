begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d1', 'pro@test.local');
insert into public.entitlements (user_id, status, current_period_end, plan) values
  ('00000000-0000-0000-0000-0000000000d1', 'active', now() + interval '30 days', 'pro');

select is((select markup from public.ai_billing_config), 1.10::numeric, 'markup is a flat 10%');

-- The hosted catalogue, at provider list price per million tokens.
select results_eq(
  $$ select id, provider, tier, input_usd_per_mtok, output_usd_per_mtok, cache_write_usd_per_mtok, cache_read_usd_per_mtok, max_input_tokens
     from public.ai_models where id in ('claude-haiku-5-5', 'claude-fable-5-2', 'gpt-6-luna', 'gpt-6.3-astra') order by id $$,
  $$ values
     ('claude-fable-5-2'::text, 'anthropic'::text, 'pro'::text, 8::numeric, 40::numeric, 10::numeric, 0.20::numeric, null::int),
     ('claude-haiku-5-5', 'anthropic', 'sync', 0.10, 0.50, 0.125, 0.01, 100000),
     ('gpt-6-luna', 'openai', 'sync', 0.10, 0.50, 0, 0.01, 272000),
     ('gpt-6.3-astra', 'openai', 'pro', 8, 40, 0, 0.40, 272000) $$,
  'the catalogue carries list prices, tiers and input caps'
);
select is((select count(*) from public.ai_models where tier = 'sync' and enabled), 6::bigint, 'Sync gets six models');
select is((select count(*) from public.ai_models where tier = 'pro' and enabled), 2::bigint, 'Pro adds Fable 5.2 and GPT-6.3 Astra');

-- 1M input, 100k output, 200k cache write, 1M cache read on Sonnet 5.5:
-- 2 + 1 + 0.5 + 0.1 = $3.60 at list price; billed $3.96.
create temp table t_res as
  select * from public.ai_reserve('00000000-0000-0000-0000-0000000000d1', 'claude-sonnet-5-5', 10);
select public.ai_settle((select usage_id from t_res), 1000000, 100000, 200000, 1000000);
select results_eq(
  format('select plan, cache_write_tokens, cache_read_tokens, cost_usd, billed_usd from public.ai_usage where id = %s', (select usage_id from t_res)),
  $$ values ('pro'::text, 200000::bigint, 1000000::bigint, 3.6::numeric, 3.96::numeric) $$,
  'settle prices every token type and bills list price x markup'
);

create temp table t_res2 as
  select * from public.ai_reserve('00000000-0000-0000-0000-0000000000d1', 'gpt-6-luna', 10);
select public.ai_settle((select usage_id from t_res2), 1000, 1000);
select is(
  (select cache_read_tokens from public.ai_usage where id = (select usage_id from t_res2)),
  0::bigint,
  'cache token counts default to zero'
);

update public.ai_billing_config set markup = 1.5;
create temp table t_res3 as
  select * from public.ai_reserve('00000000-0000-0000-0000-0000000000d1', 'claude-sonnet-5-5', 10);
select public.ai_settle((select usage_id from t_res3), 1000000, 0);
select is((select billed_usd from public.ai_usage where id = (select usage_id from t_res3)), 3::numeric, 'the markup comes from config');
select throws_ok($$ update public.ai_billing_config set markup = 0.9 $$, '23514', null, 'a markup below cost is rejected');

-- Signed-in users read the price list, with Tiddly's price beside the list price.
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
set local role authenticated;
select results_eq(
  $$ select model_id, input_usd_per_mtok, tiddly_input_usd_per_mtok, tiddly_output_usd_per_mtok, tiddly_cache_write_usd_per_mtok, tiddly_cache_read_usd_per_mtok
     from public.ai_price_list() where model_id = 'claude-sonnet-5-5' $$,
  $$ values ('claude-sonnet-5-5'::text, 2::numeric, 3::numeric, 15::numeric, 3.75::numeric, 0.15::numeric) $$,
  'the price list shows list and Tiddly prices'
);
select is((select count(*) from public.ai_price_list()), 8::bigint, 'the price list covers enabled models');
select throws_ok($$ select * from public.ai_billing_config $$, '42501', null, 'users cannot read billing config directly');
select throws_ok(
  $$ select public.ai_settle(1, 0, 0, 0, 0) $$,
  '42501', null,
  'users cannot settle'
);

select * from finish();
rollback;
