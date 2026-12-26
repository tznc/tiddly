begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

-- e1 owns a named and an unnamed wiki and pays. e2 is invited to both. e3
-- signed up with e2's address but never confirmed it. e4 is unrelated.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000e1', 'owner@names.test', now()),
  ('00000000-0000-0000-0000-0000000000e2', 'friend@names.test', now()),
  ('00000000-0000-0000-0000-0000000000e3', 'FRIEND@names.test', null),
  ('00000000-0000-0000-0000-0000000000e4', 'stranger@names.test', now());
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000e1', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
create temp table t_named as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
create temp table t_unnamed as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
grant select on t_named, t_unnamed to authenticated;
select public.set_wiki_name((select id from t_named), 'My Thesis');
select public.invite_wiki_member((select id from t_named), 'friend@names.test', 'viewer');
select public.invite_wiki_member((select id from t_unnamed), 'friend@names.test', 'editor');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e2');
select results_eq(
  $$ select wiki_id, wiki_name from public.my_wiki_invites() order by role $$,
  $$ values ((select id from t_unnamed), null::text), ((select id from t_named), 'My Thesis') $$,
  'the invitee sees the wiki name, or null if it has none');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e3');
select is_empty($$ select wiki_name from public.my_wiki_invites() $$,
  'an unconfirmed address sees no names');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e4');
select is_empty($$ select wiki_name from public.my_wiki_invites() $$,
  'another address sees no names');

reset role;
select ok(not has_function_privilege('anon', 'public.my_wiki_invites()', 'execute'),
  'anon cannot list invites');
select ok(
  (select prosecdef and proconfig = array['search_path=""'] from pg_proc
     where oid = 'public.my_wiki_invites()'::regprocedure),
  'the function stays security definer with an empty search_path');

select * from finish();
rollback;
