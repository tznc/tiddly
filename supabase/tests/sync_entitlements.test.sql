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
create temp table t_wiki as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
grant select on t_wiki to authenticated;
-- Accepted invites, so the owner can add members (collab_invites.test.sql).
reset role;
insert into public.wiki_invites (wiki_id, invited_by, email, role, accepted_by)
  select w.id, '00000000-0000-0000-0000-0000000000a1', usr.email, v.role, v.id
  from t_wiki w, (values
    ('00000000-0000-0000-0000-0000000000a2'::uuid, 'editor'),
    ('00000000-0000-0000-0000-0000000000a3'::uuid, 'editor')) v(id, role)
  join auth.users usr on usr.id = v.id;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000a2', 'editor', 1, '{}', '{}');
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000a3', 'editor', 1, '{}', '{}');
select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(1)], array['\xaa'::bytea]);

select ok(public.has_sync_entitlement(), 'active subscription is entitled');
select is((select count(*) from public.entitlements), 1::bigint, 'users read only their own entitlement');
select throws_ok(
  $$ update public.entitlements set current_period_end = now() + interval '10 years' $$,
  '42501', null,
  'users cannot change entitlements'
);

-- Free user: cannot create a wiki, but syncs a paid owner's wiki
-- (collab_access.test.sql covers this in full).
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a3');
select ok(not public.has_sync_entitlement(), 'no subscription is not entitled');
select throws_ok($$ select public.create_device_wiki(gen_random_uuid(), '{}', '{}') $$, 'PT402', 'sync requires a paid subscription', 'free user cannot create a wiki');
select lives_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(2)], array['\xbb'::bytea]) $$,
  'free member of a paid owner''s wiki can push'
);
select is((select count(*) from public.changes), 2::bigint, 'free member of a paid owner''s wiki can pull');

-- Lapsed user: subscription ended, or period passed without a renewal event.
reset role;
update public.entitlements set status = 'canceled' where user_id = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');
select ok(not public.has_sync_entitlement(), 'canceled subscription is not entitled');
select is((select count(*) from public.changes), 2::bigint, 'a lapsed member still pulls while the owner pays');

reset role;
update public.entitlements set status = 'active', current_period_end = now() - interval '1 day'
  where user_id = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');
select ok(not public.has_sync_entitlement(), 'active status past its period end is not entitled');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select is((select count(*) from public.changes), 2::bigint, 'paid owner still pulls');

select * from finish();
rollback;
