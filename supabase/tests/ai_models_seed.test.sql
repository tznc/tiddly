begin;
create extension if not exists pgtap with schema extensions;
select plan(2);

select results_eq(
  $$ select provider, upstream_model, tier, enabled from public.ai_models where id = 'gpt-5.6-luna' $$,
  $$ values ('openai'::text, 'gpt-5.6-luna'::text, 'free'::text, true) $$,
  'Luna is the enabled free-tier model'
);
select is(
  (select count(*) from public.ai_models where tier = 'free' and enabled),
  1::bigint,
  'Luna is the only free-tier model'
);

select * from finish();
rollback;
