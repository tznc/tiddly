begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

select is(
  (select schedule from cron.job where jobname = 'ai-meter'),
  '*/15 * * * *',
  'the ai-meter sweep runs every 15 minutes'
);
select is(
  (select command from cron.job where jobname = 'ai-meter'),
  'select public.ai_meter_sweep()',
  'the job calls the sweep'
);
select ok(
  not has_function_privilege('authenticated', 'public.ai_meter_sweep()', 'execute'),
  'users cannot start the sweep'
);

select is(public.ai_meter_sweep(), null::bigint, 'without the Vault secrets the sweep sends nothing');

select vault.create_secret('http://kong:8000', 'project_url');
select vault.create_secret('svc-key', 'ai_meter_service_key');
create temp table sweep as select public.ai_meter_sweep() as request_id;
select ok(
  (select url = 'http://kong:8000/functions/v1/ai-meter' and headers->>'Authorization' = 'Bearer svc-key'
   from net.http_request_queue where id = (select request_id from sweep)),
  'with them it POSTs to ai-meter with the service key'
);

select * from finish();
rollback;
