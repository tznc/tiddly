begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1', 'pub@rpc.test'),
  ('00000000-0000-0000-0000-0000000000d2', 'noname@rpc.test'),
  ('00000000-0000-0000-0000-0000000000d3', 'free@rpc.test');
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000d1', 'active', now() + interval '30 days'),
  ('00000000-0000-0000-0000-0000000000d2', 'active', now() + interval '30 days');
insert into public.usernames (user_id, username) values
  ('00000000-0000-0000-0000-0000000000d1', 'pubber'),
  ('00000000-0000-0000-0000-0000000000d3', 'freeloader');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

-- Only the service role (the publish Edge Function) may call these.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select throws_ok(
  $$ select public.begin_publish('00000000-0000-0000-0000-0000000000d1', 'notes', 'static', 10, 1) $$,
  '42501', null, 'signed-in users cannot call begin_publish'
);
reset role;
set local role service_role;

-- Preconditions.
select throws_ok(
  $$ select public.begin_publish('00000000-0000-0000-0000-0000000000d3', 'notes', 'static', 10, 1) $$,
  'PT402', null, 'unpaid user cannot publish'
);
select throws_ok(
  $$ select public.begin_publish('00000000-0000-0000-0000-0000000000d2', 'notes', 'static', 10, 1) $$,
  'P0002', null, 'user without a username cannot publish'
);
select throws_ok(
  $$ select public.begin_publish('00000000-0000-0000-0000-0000000000d1', 'notes', 'static', 500 * 1024 * 1024 + 1, 1) $$,
  'PT413', null, 'over 500 MB is refused'
);
select throws_ok(
  $$ select public.begin_publish('00000000-0000-0000-0000-0000000000d1', 'notes', 'static', 10, 20001) $$,
  'PT413', null, 'over 20000 files is refused'
);
select throws_ok(
  $$ select public.begin_publish('00000000-0000-0000-0000-0000000000d1', 'notes', 'pdf', 10, 1) $$,
  '22023', null, 'unknown mode is refused'
);

-- First publish: begin, then commit.
create temp table t1 as
  select * from public.begin_publish('00000000-0000-0000-0000-0000000000d1', 'notes', 'static', 100, 2);
select is((select username from t1), 'pubber', 'begin returns the username');
select ok((select version from t1) is not null, 'begin returns a new version');
select is((select previous_version from t1), null, 'first publish has no previous version');
select is(
  (select current_version from public.published_wikis where id = (select wiki_id from t1)),
  null, 'nothing is live before commit'
);
select throws_ok(
  $$ select * from public.commit_publish('00000000-0000-0000-0000-0000000000d1', (select wiki_id from t1), 'wrong', 100, 2) $$,
  'P0002', null, 'commit with a stale version is refused'
);
create temp table c1 as
  select * from public.commit_publish('00000000-0000-0000-0000-0000000000d1', (select wiki_id from t1), (select version from t1), 100, 2);
select is(
  (select current_version from public.published_wikis where id = (select wiki_id from t1)),
  (select version from t1), 'commit makes the version live'
);
select is((select replaced_version from c1), null, 'first commit replaces nothing');

-- Republish: the old version is returned for deletion.
create temp table t2 as
  select * from public.begin_publish('00000000-0000-0000-0000-0000000000d1', 'notes', 'interactive', 50, 1);
select is((select wiki_id from t2), (select wiki_id from t1), 'republish keeps the wiki id');
select is((select previous_version from t2), (select version from t1), 'begin reports the live version');
create temp table c2 as
  select * from public.commit_publish('00000000-0000-0000-0000-0000000000d1', (select wiki_id from t2), (select version from t2), 50, 1);
select is((select replaced_version from c2), (select version from t1), 'commit returns the replaced version');
select is(
  (select mode from public.published_wikis where id = (select wiki_id from t2)),
  'interactive', 'republish can change the mode'
);

-- Wiki count limit: 20 per user.
select lives_ok(
  $$ select count(*) from generate_series(2, 20) i,
       lateral public.begin_publish('00000000-0000-0000-0000-0000000000d1', 'w' || i, 'static', 1, 1) $$,
  'up to 20 wikis'
);
select throws_ok(
  $$ select public.begin_publish('00000000-0000-0000-0000-0000000000d1', 'w21', 'static', 1, 1) $$,
  'PT413', null, 'the 21st wiki is refused'
);

-- Unpublish returns what to delete.
select is(
  (select live_version from public.unpublish('00000000-0000-0000-0000-0000000000d1', 'notes')),
  (select version from t2), 'unpublish returns the live version to delete'
);

select * from finish();
rollback;
