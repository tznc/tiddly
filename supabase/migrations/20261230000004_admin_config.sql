-- App-wide settings live in tiddly_internal.admin_config, one row per key.
-- Operators edit them in the Supabase dashboard (Table Editor, schema
-- tiddly_internal). Clients have no access to tiddly_internal and it is not
-- exposed through the API; service code reads and writes through
-- admin_config_get / admin_config_set, which only the service role can call.
-- A key with a JSON Schema in admin_config_schemas is checked on write, so a
-- bad edit is refused instead of breaking billing.
create schema if not exists tiddly_internal;
revoke all on schema tiddly_internal from public, anon, authenticated;

create function tiddly_internal.require_service_role()
returns void
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role'
     and current_user not in ('postgres', 'supabase_admin', 'service_role') then
    raise exception 'service role required' using errcode = '42501';
  end if;
end;
$$;

create table tiddly_internal.admin_config (
  key text primary key,
  value jsonb not null,
  description text,
  updated_at timestamptz not null default now()
);
alter table tiddly_internal.admin_config enable row level security;
revoke all on tiddly_internal.admin_config from public, anon, authenticated;

-- JSON Schema per key (pg_jsonschema). A key with a schema must match it on
-- every write; a key without one is free-form. Edit a schema here to change
-- what a key accepts.
create extension if not exists pg_jsonschema with schema extensions;

create table tiddly_internal.admin_config_schemas (
  key text primary key,
  schema json not null check (extensions.json_matches_schema('{"type":"object"}', schema))
);
alter table tiddly_internal.admin_config_schemas enable row level security;
revoke all on tiddly_internal.admin_config_schemas from public, anon, authenticated;

create function tiddly_internal.admin_config_validate()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_schema json := (select s.schema from tiddly_internal.admin_config_schemas s where s.key = new.key);
begin
  new.updated_at := now();
  if v_schema is not null and not extensions.jsonb_matches_schema(v_schema, new.value) then
    raise exception 'admin_config: % does not match its schema', new.key;
  end if;
  return new;
end;
$$;

create trigger admin_config_validate
  before insert or update on tiddly_internal.admin_config
  for each row execute function tiddly_internal.admin_config_validate();

revoke all on function tiddly_internal.admin_config_validate() from public, anon, authenticated;
revoke all on function tiddly_internal.require_service_role() from public, anon, authenticated;

-- Service code (Edge Functions) reads and writes settings here; clients
-- cannot call either.
create function public.admin_config_get(p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform tiddly_internal.require_service_role();
  return (select c.value from tiddly_internal.admin_config c where c.key = p_key);
end;
$$;

create function public.admin_config_set(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform tiddly_internal.require_service_role();
  insert into tiddly_internal.admin_config (key, value) values (p_key, p_value)
  on conflict (key) do update set value = excluded.value;
end;
$$;

revoke all on function public.admin_config_get(text) from public, anon, authenticated;
revoke all on function public.admin_config_set(text, jsonb) from public, anon, authenticated;
grant execute on function public.admin_config_get(text) to service_role;
grant execute on function public.admin_config_set(text, jsonb) to service_role;

-- Internal test accounts and their checkout coupon. The billing function
-- applies coupon_id when the caller's email equals one of emails exactly; an
-- empty list or coupon_id turns it off.
insert into tiddly_internal.admin_config_schemas (key, schema) values
  ('test_coupon', '{
    "type": "object",
    "required": ["emails", "coupon_id"],
    "properties": {
      "emails": {"type": "array", "items": {"type": "string"}},
      "coupon_id": {"type": "string"}
    }
  }');

insert into tiddly_internal.admin_config (key, value, description) values
  ('test_coupon', '{"emails": [], "coupon_id": ""}',
   'Internal test account emails and the Stripe coupon applied to their checkouts (100% off). An empty list or coupon_id disables it.');
