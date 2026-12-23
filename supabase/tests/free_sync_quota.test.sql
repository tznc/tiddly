begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'free@quota.test'),
  ('00000000-0000-0000-0000-0000000000a1', 'paid@quota.test');
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000a1', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;
create function pg_temp.push(p_wiki uuid, p_bytes int) returns void language sql as $$
  select from public.push_changes(p_wiki, gen_random_uuid(), 1,
    array[gen_random_bytes(32)], array[convert_to(repeat('x', p_bytes), 'UTF8')])
$$;

-- Free users create at most two synced wikis.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
create temp table t_w1 as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
select ok((select id from t_w1) is not null, 'a free user creates a first wiki');
create temp table t_w2 as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
select ok((select id from t_w2) is not null, 'and a second');
select throws_ok(
  $$ select public.create_device_wiki(gen_random_uuid(), '{}', '{}') $$,
  'PT402', 'free plan allows 2 synced wikis', 'a third needs a subscription'
);
select results_eq(
  $$ select synced_wikis, max_synced_wikis, used_bytes, quota_bytes, paid from public.sync_plan_usage() $$,
  $$ values (2, 2, 0::bigint, 10485760::bigint, false) $$,
  'usage reports wikis, bytes and limits'
);

-- Pushes count against the 10 MB quota across all owned wikis.
select public.sync_round_begin((select id from t_w1));
select lives_ok($$ select pg_temp.push((select id from t_w1), 6 * 1024 * 1024) $$, 'a 6 MB push fits');
select is((select used_bytes from public.sync_plan_usage()), 6291456::bigint, 'usage counts change bytes');
select throws_ok(
  $$ select pg_temp.push((select id from t_w1), 5 * 1024 * 1024) $$,
  'PT413', null, 'a push past 10 MB is refused'
);
select lives_ok($$ select pg_temp.push((select id from t_w1), 4 * 1024 * 1024) $$, 'up to the quota is fine');
select lives_ok($$ select pg_temp.push((select id from t_w1), 0) $$, 'an empty payload still fits');

-- Assets count too, and uploads stop once the quota is spent.
reset role;
insert into storage.objects (bucket_id, name, metadata)
  values ('wiki-assets', (select id from t_w1)::text || '/' || repeat('b', 64), '{"size": 1}');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select is((select used_bytes from public.sync_plan_usage()), 10485761::bigint, 'usage counts asset bytes');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name, owner) values ('wiki-assets', (select id from t_w1)::text || '/' || repeat('c', 64), auth.uid()) $$,
  '42501', null, 'no uploads once over quota'
);

-- Deleting data frees quota (a deleted wiki frees its slot too).
reset role;
delete from public.wikis where id = (select id from t_w2);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select lives_ok($$ select public.create_device_wiki(gen_random_uuid(), '{}', '{}') $$, 'a freed slot can be reused');

-- Paid users are unlimited.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
create temp table t_p as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
select public.create_device_wiki(gen_random_uuid(), '{}', '{}');
select lives_ok($$ select public.create_device_wiki(gen_random_uuid(), '{}', '{}') $$, 'paid users create more than two wikis');
select lives_ok($$
  select pg_temp.push((select id from t_p), 9 * 1024 * 1024);
  select pg_temp.push((select id from t_p), 9 * 1024 * 1024);
$$, 'paid pushes ignore the free quota');
select is((select paid from public.sync_plan_usage()), true, 'usage reports the paid plan');

select * from finish();
rollback;
