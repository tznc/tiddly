begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

-- b1 owns two wikis and pays. b2 is an editor of the first and invited to
-- the second. b3 has a pending invite to the first.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000b1', 'owner@reinvite.test', now()),
  ('00000000-0000-0000-0000-0000000000b2', 'Member@reinvite.test', now()),
  ('00000000-0000-0000-0000-0000000000b3', 'other@reinvite.test', now());
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000b1', 'active', now() + interval '30 days');
insert into public.account_identities (user_id, identity_key)
  select id, decode(repeat('0b', 32), 'hex') from auth.users where email like '%@reinvite.test';

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
create temp table t_wiki as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
create temp table t_second as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
grant select on t_wiki, t_second to authenticated;
select public.invite_wiki_member((select id from t_second), 'member@reinvite.test', 'viewer');
select public.invite_wiki_member((select id from t_wiki), 'other@reinvite.test', 'viewer');
reset role;
insert into public.wiki_members (wiki_id, user_id, role)
  values ((select id from t_wiki), '00000000-0000-0000-0000-0000000000b2', 'editor');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select throws_ok(
  $$ select public.invite_wiki_member((select id from t_wiki), ' MEMBER@reinvite.test ', 'viewer') $$,
  '22023', 'this person is already a member; to change their role, remove them and invite them again',
  'a member cannot be invited again');
select is((select count(*) from public.wiki_invites where wiki_id = (select id from t_wiki)), 1::bigint,
  'the refused invite is not stored');

-- A pending invite for a member, left from before invites of members were refused.
reset role;
insert into public.wiki_invites (wiki_id, invited_by, email, role)
  values ((select id from t_wiki), '00000000-0000-0000-0000-0000000000b1', 'member@reinvite.test', 'viewer');
create temp table t_leftover as select id from public.wiki_invites
  where wiki_id = (select id from t_wiki) and email = 'member@reinvite.test';
grant select on t_leftover to authenticated;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select lives_ok(
  $$ select public.remove_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000b2', 2, 0, '{}', '{}', '\x99') $$,
  'the owner removes the member');
select is((select array_agg(email) from public.wiki_invites where wiki_id = (select id from t_wiki)),
  array['other@reinvite.test'], 'their pending invite goes too, and other invites stay');
select is((select count(*) from public.wiki_invites where wiki_id = (select id from t_second)), 1::bigint,
  'their invite to another wiki stays');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select throws_ok($$ select public.accept_wiki_invite((select id from t_leftover)) $$,
  '42501', null, 'the removed member cannot accept the old invite');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select lives_ok(
  $$ select public.invite_wiki_member((select id from t_wiki), 'member@reinvite.test', 'viewer') $$,
  'a removed member can be invited again');

-- An invite they accepted under an address they have since changed.
reset role;
delete from public.wiki_invites where wiki_id = (select id from t_wiki) and email = 'member@reinvite.test';
insert into public.wiki_members (wiki_id, user_id, role)
  values ((select id from t_wiki), '00000000-0000-0000-0000-0000000000b2', 'editor');
insert into public.wiki_invites (wiki_id, invited_by, email, role, accepted_by)
  values ((select id from t_wiki), '00000000-0000-0000-0000-0000000000b1', 'former@reinvite.test', 'viewer',
          '00000000-0000-0000-0000-0000000000b2');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select lives_ok(
  $$ select public.remove_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000b2', 3, 0, '{}', '{}', '\x99') $$,
  'the owner removes them again');
select is((select array_agg(email) from public.wiki_invites where wiki_id = (select id from t_wiki)),
  array['other@reinvite.test'], 'an invite they accepted goes, whatever its address');

select * from finish();
rollback;
