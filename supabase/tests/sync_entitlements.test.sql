begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'paid@test.local'),
  ('00000000-0000-0000-0000-0000000000a2', 'lapsed@test.local'),
  ('00000000-0000-0000-0000-0000000000a3', 'free@test.local');

insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000a1', 'active', now() + interval '30 days'),
  ('00000000-0000-0000-0000-0000000000a2', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

create function pg_temp.k(p_byte int) returns bytea language sql as $$
  select decode(repeat(lpad(to_hex(p_byte), 2, '0'), 32), 'hex')
$$;

-- Paid user creates a wiki, adds the (currently paid) second user and pushes.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
create temp table t_wiki as select public.create_wiki('\x01'::bytea) as id;
grant select on t_wiki to authenticated;
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000a2', 'editor', '\x02');
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000a3', 'editor', '\x03');
select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(1)], array['\xaa'::bytea]);

select ok(public.has_sync_entitlement(), 'active subscription is entitled');
select is((select count(*) from public.entitlements), 1::bigint, 'users read only their own entitlement');
select throws_ok(
  $$ update public.entitlements set current_period_end = now() + interval '10 years' $$,
  '42501', null,
  'users cannot change entitlements'
);

-- Free user: blocked from every sync path.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a3');
select ok(not public.has_sync_entitlement(), 'no subscription is not entitled');
select throws_ok($$ select public.create_wiki('\x01') $$, 'PT402', 'sync requires a paid subscription', 'free user cannot create a wiki');
select throws_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(2)], array['\xbb'::bytea]) $$,
  'PT402', 'sync requires a paid subscription', 'free member cannot push'
);
select is((select count(*) from public.changes), 0::bigint, 'free member cannot pull');

-- Lapsed user: subscription ended, or period passed without a renewal event.
reset role;
update public.entitlements set status = 'canceled' where user_id = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');
select ok(not public.has_sync_entitlement(), 'canceled subscription is not entitled');
select is((select count(*) from public.changes), 0::bigint, 'lapsed member cannot pull');

reset role;
update public.entitlements set status = 'active', current_period_end = now() - interval '1 day'
  where user_id = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');
select ok(not public.has_sync_entitlement(), 'active status past its period end is not entitled');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select is((select count(*) from public.changes), 1::bigint, 'paid member still pulls');

select * from finish();
rollback;
