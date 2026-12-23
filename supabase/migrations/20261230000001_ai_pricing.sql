-- Per-token pricing for hosted AI on the Sync and Pro plans.
--   billed = provider list price x markup
-- `markup` is one flat value for every model (1.10 = 10%). Each settled call
-- stores its cost at list price and the amount billed. Input, output, cache
-- write and cache read tokens are priced separately.

create table public.ai_billing_config (
  id boolean primary key default true check (id),
  markup numeric not null check (markup >= 1)
);
insert into public.ai_billing_config (markup) values (1.10);
alter table public.ai_billing_config enable row level security;
revoke all on public.ai_billing_config from anon, authenticated;

-- `max_input_tokens` caps the prompt size the proxy accepts, so a call never
-- reaches a provider's higher long-context price.
alter table public.ai_models
  add column cache_write_usd_per_mtok numeric not null default 0,
  add column cache_read_usd_per_mtok numeric not null default 0,
  add column max_input_tokens int check (max_input_tokens > 0);

alter table public.ai_usage
  add column cache_write_tokens bigint not null default 0,
  add column cache_read_tokens bigint not null default 0,
  add column plan text check (plan in ('sync', 'pro')),
  add column billed_usd numeric;

-- List prices per million tokens. Anthropic cache writes use the 5-minute TTL.
-- OpenAI has no cache-write charge.
insert into public.ai_models
  (id, provider, upstream_model, tier, input_usd_per_mtok, output_usd_per_mtok,
   cache_write_usd_per_mtok, cache_read_usd_per_mtok, max_input_tokens)
values
  ('claude-haiku-5-5', 'anthropic', 'claude-haiku-5-5', 'sync', 0.10, 0.50, 0.125, 0.01, 100000),
  ('claude-sonnet-5-5', 'anthropic', 'claude-sonnet-5-5', 'sync', 2, 10, 2.50, 0.10, null),
  ('claude-opus-5-5', 'anthropic', 'claude-opus-5-5', 'sync', 4, 20, 5, 0.20, null),
  ('claude-fable-5-2', 'anthropic', 'claude-fable-5-2', 'pro', 8, 40, 10, 0.20, null),
  ('gpt-6-luna', 'openai', 'gpt-6-luna', 'sync', 0.10, 0.50, 0, 0.01, 272000),
  ('gpt-6.1-terra', 'openai', 'gpt-6.1-terra', 'sync', 1, 5, 0, 0.05, 272000),
  ('gpt-6.2-sol', 'openai', 'gpt-6.2-sol', 'sync', 2, 10, 0, 0.10, 272000),
  ('gpt-6.3-astra', 'openai', 'gpt-6.3-astra', 'pro', 8, 40, 0, 0.40, 272000)
on conflict (id) do update set
  provider = excluded.provider,
  upstream_model = excluded.upstream_model,
  tier = excluded.tier,
  input_usd_per_mtok = excluded.input_usd_per_mtok,
  output_usd_per_mtok = excluded.output_usd_per_mtok,
  cache_write_usd_per_mtok = excluded.cache_write_usd_per_mtok,
  cache_read_usd_per_mtok = excluded.cache_read_usd_per_mtok,
  max_input_tokens = excluded.max_input_tokens,
  enabled = true;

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

  insert into public.ai_usage (user_id, model_id, status, reserved_tokens, plan)
  values (p_user, p_model, 'reserved', p_estimate, v_plan)
  returning id into v_id;
  return query select v_id, v_plan, null::bigint;
end;
$$;

drop function public.ai_settle(bigint, bigint, bigint);
create function public.ai_settle(
  p_usage_id bigint, p_input bigint, p_output bigint,
  p_cache_write bigint default 0, p_cache_read bigint default 0
)
returns table (remaining bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  update public.ai_usage u
  set status = 'settled',
      reserved_tokens = 0,
      input_tokens = p_input,
      output_tokens = p_output,
      cache_write_tokens = p_cache_write,
      cache_read_tokens = p_cache_read,
      cost_usd = c.cost,
      billed_usd = c.cost * (select markup from public.ai_billing_config)
  from (
    select u2.id,
           (p_input * m.input_usd_per_mtok + p_output * m.output_usd_per_mtok
            + p_cache_write * m.cache_write_usd_per_mtok + p_cache_read * m.cache_read_usd_per_mtok) / 1000000 as cost
    from public.ai_usage u2 join public.ai_models m on m.id = u2.model_id
    where u2.id = p_usage_id
  ) c
  where u.id = c.id and u.status = 'reserved'
  returning u.user_id into v_user;
  if v_user is null then
    raise exception 'reservation not found or already settled' using errcode = 'P0002';
  end if;
  return query select null::bigint;
end;
$$;

-- Price per million tokens: provider list price and Tiddly's price.
create function public.ai_price_list()
returns table (
  model_id text, provider text, tier text,
  input_usd_per_mtok numeric, output_usd_per_mtok numeric,
  cache_write_usd_per_mtok numeric, cache_read_usd_per_mtok numeric,
  tiddly_input_usd_per_mtok numeric, tiddly_output_usd_per_mtok numeric,
  tiddly_cache_write_usd_per_mtok numeric, tiddly_cache_read_usd_per_mtok numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.provider, m.tier,
         m.input_usd_per_mtok, m.output_usd_per_mtok, m.cache_write_usd_per_mtok, m.cache_read_usd_per_mtok,
         m.input_usd_per_mtok * c.markup, m.output_usd_per_mtok * c.markup,
         m.cache_write_usd_per_mtok * c.markup, m.cache_read_usd_per_mtok * c.markup
  from public.ai_models m cross join public.ai_billing_config c
  where m.enabled
  order by m.tier desc, m.provider, m.input_usd_per_mtok, m.id
$$;

revoke execute on function public.ai_settle(bigint, bigint, bigint, bigint, bigint) from public, anon, authenticated;
revoke execute on function public.ai_price_list() from public, anon;
grant execute on function public.ai_price_list() to authenticated;
