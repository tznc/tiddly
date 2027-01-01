begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

-- a1 owns the wikis and pays; a2 is invited as an editor; a3 is a stranger. One device each.
insert into auth.users (id, email, email_confirmed_at)
  select ('00000000-0000-0000-0000-0000000000a' || n)::uuid, 'u' || n || '@signed.test', now()
  from generate_series(1, 3) n;
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000a1', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;
create function pg_temp.b(p_byte int, p_len int) returns bytea language sql as $$
  select decode(repeat(lpad(to_hex(p_byte), 2, '0'), p_len), 'hex')
$$;
create function pg_temp.u(p_n int) returns uuid language sql as $$
  select ('00000000-0000-0000-0000-0000000000a' || p_n)::uuid
$$;
create function pg_temp.dev(p_n int) returns uuid language sql as $$
  select ('00000000-0000-0000-0000-0000000000e' || p_n)::uuid
$$;
-- Runs the deferred checks, as a commit would.
create function pg_temp.commit() returns void language plpgsql as $$
begin
  set constraints all immediate;
  set constraints all deferred;
end;
$$;
-- Makes every stored list look like one from an earlier transaction.
create function pg_temp.age_lists() returns void language sql security definer as $$
  update public.wiki_member_lists set updated_at = now() - interval '1 hour'
$$;

insert into public.account_identities (user_id, identity_key)
  select pg_temp.u(n), pg_temp.b(n, 32) from generate_series(1, 3) n;
insert into public.devices (id, user_id, kind, x25519, kem, signing, cert_sig)
  select pg_temp.dev(n), pg_temp.u(n), 'device',
         pg_temp.b(n, 32), pg_temp.b(n, 1184), pg_temp.b(n, 32), pg_temp.b(n, 64)
  from generate_series(1, 3) n;

create temp table t (signed uuid, plain uuid);
insert into t values (gen_random_uuid(), gen_random_uuid());
grant select on t to authenticated;

select pg_temp.act_as(pg_temp.u(1));
select public.create_signed_wiki((select signed from t), array[pg_temp.dev(1)], array['\x11'::bytea],
  pg_temp.b(1, 64), '\x01', pg_temp.b(2, 64));
select lives_ok('select pg_temp.commit()', 'a signed wiki is created');
select results_eq('select version, signed_by, members, signature from public.wiki_member_lists',
  $$ values (1, pg_temp.u(1), '\x01'::bytea, pg_temp.b(2, 64)) $$, 'its first member list is stored');
select results_eq('select key_version, signed_by, signature from public.wiki_key_signatures',
  $$ values (1, pg_temp.u(1), pg_temp.b(1, 64)) $$, 'its first key signature is stored');

select public.invite_signed_wiki_member((select signed from t), 'u2@signed.test', 'editor', pg_temp.b(3, 64));
select is((select signature from public.wiki_invites), pg_temp.b(3, 64), 'an invite keeps its signature');

select pg_temp.act_as(pg_temp.u(2));
select public.accept_wiki_invite(id) from public.my_wiki_invites();
select pg_temp.act_as(pg_temp.u(1));
select pg_temp.age_lists();
select public.add_signed_wiki_member((select signed from t), pg_temp.u(2), 'editor', 1,
  array[pg_temp.dev(2)], array['\x12'::bytea], 2, '\x02', pg_temp.b(4, 64));
select lives_ok('select pg_temp.commit()', 'a signed add passes the checks');
select results_eq('select version, members, signature from public.wiki_member_lists',
  $$ values (2, '\x02'::bytea, pg_temp.b(4, 64)) $$, 'the add stores the new list');

select throws_ok($$ select public.sign_wiki_members((select signed from t), 2, '\x03', pg_temp.b(5, 64)) $$,
  '40001', 'stale member list', 'a list version is used once');
select throws_ok($$ select public.sign_wiki_members((select signed from t), 4, '\x03', pg_temp.b(5, 64)) $$,
  '40001', 'stale member list', 'a list version is not skipped');
select lives_ok($$ select public.sign_wiki_members((select signed from t), 3, '\x03', pg_temp.b(5, 64)) $$,
  'the owner publishes the next list');

select pg_temp.act_as(pg_temp.u(2));
select throws_ok($$ select public.sign_wiki_members((select signed from t), 4, '\x04', pg_temp.b(5, 64)) $$,
  '42501', 'only owners can sign the member list', 'an editor cannot store a list');
select throws_ok($$ select public.invite_signed_wiki_member((select signed from t), 'u3@signed.test', 'editor',
    pg_temp.b(3, 64)) $$, '42501', 'only owners can invite', 'an editor cannot store an invite');
select throws_ok($$ select public.add_signed_wiki_member((select signed from t), pg_temp.u(3), 'editor', 1,
    array[pg_temp.dev(3)], array['\x13'::bytea], 4, '\x04', pg_temp.b(5, 64)) $$, '42501', null, 'an editor cannot add a member');
select throws_ok($$ select public.remove_signed_wiki_member((select signed from t), pg_temp.u(1), 2, 0,
    array[pg_temp.dev(2)], array['\x22'::bytea], '\x99', pg_temp.b(5, 64), 4, '\x04', pg_temp.b(5, 64)) $$,
  '42501', null, 'an editor cannot remove the owner');
select is((select count(*) from public.wiki_member_lists) + (select count(*) from public.wiki_key_signatures),
  2::bigint, 'a member reads both tables');
select public.rotate_signed_wiki_key((select signed from t), 2, 0, array[pg_temp.dev(1), pg_temp.dev(2)],
  array['\x21', '\x22']::bytea[], '\x99', pg_temp.b(6, 64));
select lives_ok('select pg_temp.commit()', 'a signed rotation passes the checks');
select results_eq('select signed_by, signature from public.wiki_key_signatures where key_version = 2',
  $$ values (pg_temp.u(2), pg_temp.b(6, 64)) $$, 'a member signs the key they made');

select pg_temp.act_as(pg_temp.u(3));
select is((select count(*) from public.wiki_member_lists) + (select count(*) from public.wiki_key_signatures),
  0::bigint, 'non-members read neither table');
select pg_temp.act_as(pg_temp.u(1));
select throws_ok('delete from public.wiki_member_lists', '42501', null, 'nobody writes lists directly');
select throws_ok('delete from public.wiki_key_signatures', '42501', null, 'nobody writes key signatures directly');
select throws_ok($$ update public.wiki_member_lists set version = 9 $$, '42501', null, 'nobody edits lists directly');
select throws_ok($$ insert into public.wiki_key_signatures values ((select signed from t), 9, pg_temp.u(1), pg_temp.b(1, 64)) $$,
  '42501', null, 'nobody adds key signatures directly');

select throws_ok($$ select public.rotate_wiki_key((select signed from t), 3, 0, array[pg_temp.dev(1), pg_temp.dev(2)],
    array['\x31', '\x32']::bytea[], '\x99'); select pg_temp.commit() $$,
  'P0001', 'update Tiddly to change this wiki', 'an unsigned rotation of a signed wiki fails');

select public.remove_signed_wiki_member((select signed from t), pg_temp.u(2), 3, 0, array[pg_temp.dev(1)],
  array['\x31'::bytea], '\x99', pg_temp.b(7, 64), 4, '\x04', pg_temp.b(8, 64));
select lives_ok('select pg_temp.commit()', 'a signed removal passes the checks');
select results_eq('select version, signed_by, members, signature from public.wiki_member_lists',
  $$ values (4, pg_temp.u(1), '\x04'::bytea, pg_temp.b(8, 64)) $$, 'the removal stores the new list');
select results_eq('select signed_by, signature from public.wiki_key_signatures where key_version = 3',
  $$ values (pg_temp.u(1), pg_temp.b(7, 64)) $$, 'the removal stores the key signature');

select public.invite_wiki_member((select signed from t), 'u2@signed.test', 'editor');
select pg_temp.act_as(pg_temp.u(2));
select public.accept_wiki_invite(id) from public.my_wiki_invites();
select pg_temp.act_as(pg_temp.u(1));
select pg_temp.age_lists();
select throws_ok($$ select public.add_wiki_member((select signed from t), pg_temp.u(2), 'editor', 3,
    array[pg_temp.dev(2)], array['\x32'::bytea]); select pg_temp.commit() $$,
  'P0001', 'update Tiddly to change this wiki', 'an unsigned add to a signed wiki fails');

select public.add_signed_wiki_member((select signed from t), pg_temp.u(2), 'editor', 3,
  array[pg_temp.dev(2)], array['\x32'::bytea], 5, '\x05', pg_temp.b(9, 64));
select pg_temp.commit();
reset role;
select lives_ok($$ delete from auth.users where id = pg_temp.u(2); select pg_temp.commit() $$,
  'a member can still delete their account');
select is((select count(*) from public.wiki_key_signatures where signed_by = pg_temp.u(2)), 1::bigint,
  'their signature stays');

select pg_temp.act_as(pg_temp.u(1));
select public.create_device_wiki((select plain from t), array[pg_temp.dev(1)], array['\x11'::bytea]);
select public.invite_wiki_member((select plain from t), 'u3@signed.test', 'viewer');
select pg_temp.act_as(pg_temp.u(3));
select public.accept_wiki_invite(id) from public.my_wiki_invites();
select pg_temp.act_as(pg_temp.u(1));
select lives_ok($$ select public.add_wiki_member((select plain from t), pg_temp.u(3), 'viewer', 1,
    array[pg_temp.dev(3)], array['\x13'::bytea]); select pg_temp.commit() $$,
  'an old app adds to a wiki without signatures');
select lives_ok($$ select public.rotate_wiki_key((select plain from t), 2, 0, array[pg_temp.dev(1), pg_temp.dev(3)],
    array['\x21', '\x23']::bytea[], '\x99'); select pg_temp.commit() $$,
  'an old app rotates a wiki without signatures');
select lives_ok($$ select public.remove_wiki_member((select plain from t), pg_temp.u(3), 3, 0,
    array[pg_temp.dev(1)], array['\x31'::bytea], '\x99'); select pg_temp.commit() $$,
  'an old app removes from a wiki without signatures');

select * from finish();
rollback;
