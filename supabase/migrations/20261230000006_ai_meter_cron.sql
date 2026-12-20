-- Runs the ai-meter sweep from pg_cron every 15 minutes. ai-proxy sends each
-- call to Stripe as it settles; the sweep sends any call that send missed.
--
-- The sweep reads two Vault secrets, set once per project outside migrations
-- because one holds the service role key:
--   select vault.create_secret('https://<ref>.supabase.co', 'project_url');
--   select vault.create_secret('<service role key>', 'ai_meter_service_key');
-- Without them it sends nothing.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- The pg_net request id, or null when the secrets are not set.
create function public.ai_meter_sweep()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url');
  v_key text := (select decrypted_secret from vault.decrypted_secrets where name = 'ai_meter_service_key');
begin
  if v_url is null or v_key is null then
    return null;
  end if;
  return net.http_post(
    url := v_url || '/functions/v1/ai-meter',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_key),
    timeout_milliseconds := 60000
  );
end;
$$;

revoke execute on function public.ai_meter_sweep() from public, anon, authenticated;

select cron.schedule('ai-meter', '*/15 * * * *', 'select public.ai_meter_sweep()');
