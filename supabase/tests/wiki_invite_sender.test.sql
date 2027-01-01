begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

-- e1 owns a wiki and invites e2. e3 is unrelated.
insert into auth.users (id, email, email_confirmed_at)
  select ('00000000-0000-0000-0000-0000000000e' || n)::uuid, 'u' || n || '@sender.test', now()
  from generate_series(1, 3) n;
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000e1', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
create temp table t_wiki as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
create temp table t_invite as
  select public.invite_wiki_member((select id from t_wiki), 'u2@sender.test', 'editor') as id;
grant select on t_invite to authenticated, anon;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e2');
select is(public.wiki_invite_sender((select id from t_invite)), '00000000-0000-0000-0000-0000000000e1'::uuid,
  'the invited person learns who invited them');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.wiki_invite_sender((select id from t_invite)), null, 'the owner gets nothing');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e3');
select is(public.wiki_invite_sender((select id from t_invite)), null, 'a stranger gets nothing');

reset role;
update auth.users set email_confirmed_at = null where id = '00000000-0000-0000-0000-0000000000e2';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e2');
select is(public.wiki_invite_sender((select id from t_invite)), null, 'an unconfirmed address gets nothing');

set local role anon;
select throws_ok($$ select public.wiki_invite_sender((select id from t_invite)) $$, '42501', null,
  'a signed-out caller cannot call it');

select * from finish();
rollback;
