begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

-- d1 owns a wiki and pays. d2 is invited. d3 signed up with d2's address in
-- another case but never confirmed it. d5 owns a wiki and has lapsed. d6 is
-- unrelated.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000d1', 'owner@invites.test', now()),
  ('00000000-0000-0000-0000-0000000000d2', 'friend@invites.test', now()),
  ('00000000-0000-0000-0000-0000000000d3', 'FRIEND@invites.test', null),
  ('00000000-0000-0000-0000-0000000000d5', 'lapsed@invites.test', now()),
  ('00000000-0000-0000-0000-0000000000d6', 'stranger@invites.test', now());
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000d1', 'active', now() + interval '30 days'),
  ('00000000-0000-0000-0000-0000000000d5', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d5');
create temp table t_lapsed as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
grant select on t_lapsed to authenticated;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
create temp table t_wiki as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
grant select on t_wiki to authenticated;
create temp table t_invite (id uuid);
grant all on t_invite to authenticated;

-- Inviting.
select lives_ok(
  $$ insert into t_invite select public.invite_wiki_member((select id from t_wiki), ' Friend@Invites.test ', 'viewer') $$,
  'the owner invites by email'
);
select is((select email from public.wiki_invites), 'friend@invites.test',
  'the email is stored trimmed and lowercased');
select throws_ok(
  $$ select public.invite_wiki_member((select id from t_wiki), 'friend@invites.test', 'editor') $$,
  '23505', null, 'the same address cannot be invited twice');
select throws_ok(
  $$ select public.invite_wiki_member((select id from t_wiki), 'owner@invites.test', 'editor') $$,
  '22023', 'you cannot invite yourself', 'the owner cannot invite themselves');
select throws_ok(
  $$ select public.invite_wiki_member((select id from t_wiki), 'x@invites.test', 'owner') $$,
  '22023', 'role must be editor or viewer', 'an invite cannot grant ownership');
select throws_ok(
  $$ select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000d2', 'viewer', 1, array['00000000-0000-0000-0000-00000000d2d2']::uuid[], array['\x02']::bytea[]) $$,
  '42501', 'the user has not accepted an invite to this wiki',
  'the owner cannot add someone who has not accepted');

-- Only a paying owner invites.
reset role;
update public.entitlements set status = 'canceled' where user_id = '00000000-0000-0000-0000-0000000000d5';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d5');
select throws_ok(
  $$ select public.invite_wiki_member((select id from t_lapsed), 'x@invites.test', 'editor') $$,
  'PT402', null, 'a lapsed owner cannot invite');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d6');
select throws_ok(
  $$ select public.invite_wiki_member((select id from t_wiki), 'x@invites.test', 'editor') $$,
  '42501', 'only owners can invite', 'a non-member cannot invite');
select is((select count(*) from public.wiki_invites), 0::bigint,
  'a non-member sees no invites');
select throws_ok(
  $$ insert into public.wiki_invites (wiki_id, invited_by, email, role)
     values ((select id from t_wiki), auth.uid(), 'y@invites.test', 'editor') $$,
  '42501', null, 'direct inserts into wiki_invites are blocked');

-- An unconfirmed account cannot claim an invite sent to its address.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d3');
select is((select count(*) from public.my_wiki_invites()), 0::bigint,
  'an unconfirmed address sees no invites');
select throws_ok(
  $$ select public.accept_wiki_invite((select id from t_invite)) $$,
  '42501', 'this invite is for another address', 'an unconfirmed address cannot accept');

-- The invitee accepts.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d2');
select results_eq(
  $$ select wiki_id, role, invited_by_email, accepted from public.my_wiki_invites() $$,
  $$ select (select id from t_wiki), 'viewer'::text, 'owner@invites.test'::text, false $$,
  'the invitee sees the invite and who sent it');
select throws_ok(
  $$ select public.accept_wiki_invite((select id from t_invite)) $$,
  '55000', 'set up sync keys before accepting', 'accepting needs a published identity');
reset role;
insert into public.account_identities (user_id, identity_key) values
  ('00000000-0000-0000-0000-0000000000d2', decode(repeat('02', 32), 'hex'));
insert into public.devices (id, user_id, kind, x25519, kem, signing, cert_sig) values
  ('00000000-0000-0000-0000-00000000d2d2', '00000000-0000-0000-0000-0000000000d2', 'device', decode(repeat('02', 32), 'hex'),
   decode(repeat('02', 1184), 'hex'), decode(repeat('02', 32), 'hex'), decode(repeat('02', 64), 'hex'));
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d2');
select lives_ok($$ select public.accept_wiki_invite((select id from t_invite)) $$,
  'the invitee accepts');
select is((select count(*) from public.wikis), 0::bigint,
  'an accepted invite alone gives no access');
select lives_ok($$ select public.accept_wiki_invite((select id from t_invite)) $$,
  'accepting again is harmless');

reset role;
-- An SSO identity can share a confirmed address with a password account.
insert into auth.users (id, email, email_confirmed_at, is_sso_user) values
  ('00000000-0000-0000-0000-0000000000d7', 'friend@invites.test', now(), true);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d7');
select throws_ok($$ select public.accept_wiki_invite((select id from t_invite)) $$,
  '42501', 'this invite was accepted by another account',
  'a second account with the same address cannot take over an accepted invite');

-- The owner wraps the key for the invitee.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is((select accepted_by from public.wiki_invites), '00000000-0000-0000-0000-0000000000d2'::uuid,
  'the owner sees who accepted');
select throws_ok(
  $$ select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000d2', 'editor', 1, array['00000000-0000-0000-0000-00000000d2d2']::uuid[], array['\x02']::bytea[]) $$,
  '22023', 'role does not match the invite', 'the owner cannot change the role while adding');
select throws_ok(
  $$ select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000d2', 'viewer', 2, array['00000000-0000-0000-0000-00000000d2d2']::uuid[], array['\x02']::bytea[]) $$,
  '40001', 'stale key version', 'a key wrapped for another version is refused');
select throws_ok(
  $$ select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000d2', 'viewer', 1, '{}', '{}') $$,
  '40001', 'wrapped keys must cover exactly the invitee''s devices', 'every device of the invitee gets the key');
select lives_ok(
  $$ select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000d2', 'viewer', 1, array['00000000-0000-0000-0000-00000000d2d2']::uuid[], array['\x02']::bytea[]) $$,
  'the owner adds the accepted invitee');
select is((select count(*) from public.wiki_invites), 0::bigint,
  'adding the member consumes the invite');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d2');
select is((select wrapped_key from public.wiki_device_keys where device_id = '00000000-0000-0000-0000-00000000d2d2'), '\x02'::bytea,
  'the invitee reads the key wrapped to their device');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');

-- The member limit counts members and pending invites.
select lives_ok(
  $$ select public.invite_wiki_member((select id from t_wiki), 'm' || i || '@invites.test', 'editor')
     from generate_series(1, 9) i $$,
  'the owner fills the remaining nine places');
select throws_ok(
  $$ select public.invite_wiki_member((select id from t_wiki), 'm10@invites.test', 'editor') $$,
  'PT403', 'this wiki has reached its member limit', 'the eleventh invite is refused');

-- Cancelling and declining.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d6');
select throws_ok(
  $$ select public.cancel_wiki_invite((select id from public.wiki_invites limit 1)) $$,
  '42501', null, 'a stranger cannot cancel an invite');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select lives_ok(
  $$ select public.cancel_wiki_invite((select id from public.wiki_invites where email = 'm1@invites.test')) $$,
  'the owner cancels an invite');
select lives_ok(
  $$ select public.invite_wiki_member((select id from t_wiki), 'm10@invites.test', 'editor') $$,
  'a cancelled invite frees its place');

select * from finish();
rollback;
