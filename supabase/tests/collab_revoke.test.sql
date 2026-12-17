begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

-- f1 owns the wiki and pays; f2 is an editor and f3 a viewer.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000f1', 'owner@revoke.test', now()),
  ('00000000-0000-0000-0000-0000000000f2', 'editor@revoke.test', now()),
  ('00000000-0000-0000-0000-0000000000f3', 'viewer@revoke.test', now());
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000f1', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

create function pg_temp.k(p_byte int) returns bytea language sql as $$
  select decode(repeat(lpad(to_hex(p_byte), 2, '0'), 32), 'hex')
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
create temp table t_wiki as select public.create_wiki('\x01'::bytea) as id;
grant select on t_wiki to authenticated;
reset role;
insert into public.wiki_invites (wiki_id, invited_by, email, role, accepted_by)
  select w.id, '00000000-0000-0000-0000-0000000000f1', u.email, v.role, v.id
  from t_wiki w, (values
    ('00000000-0000-0000-0000-0000000000f2'::uuid, 'editor'),
    ('00000000-0000-0000-0000-0000000000f3'::uuid, 'viewer')) v(id, role)
  join auth.users u on u.id = v.id;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000f2', 'editor', '\x02', 1);
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000f3', 'viewer', '\x03', 1);
select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(1)], array['\xaa'::bytea]);

-- revoke(wiki, user, new version, last sync id seen, remaining members,
-- their wrapped keys, previous key sealed under the new one)
create function pg_temp.revoke(p_user uuid, p_version int, p_members uuid[], p_keys bytea[], p_last bigint default 1) returns void language sql as $$
  select public.revoke_wiki_member((select id from t_wiki), p_user, p_version, p_last, p_members, p_keys, '\x99')
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');
select throws_ok(
  $$ select pg_temp.revoke('00000000-0000-0000-0000-0000000000f3', 2,
       array['00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2']::uuid[], array['\x21', '\x22']::bytea[]) $$,
  '42501', 'only owners can remove members', 'an editor cannot remove members');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select throws_ok(
  $$ select pg_temp.revoke('00000000-0000-0000-0000-0000000000f1', 2,
       array['00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f3']::uuid[], array['\x22', '\x23']::bytea[]) $$,
  '22023', 'the owner cannot be removed', 'the owner cannot remove themselves');
select throws_ok(
  $$ select pg_temp.revoke('00000000-0000-0000-0000-0000000000f3', 3,
       array['00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2']::uuid[], array['\x21', '\x22']::bytea[]) $$,
  '40001', 'stale key version', 'the new key version must follow the current one');
select throws_ok(
  $$ select pg_temp.revoke('00000000-0000-0000-0000-0000000000f3', 2,
       array['00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f3']::uuid[],
       array['\x21', '\x22', '\x23']::bytea[]) $$,
  '40001', 'wrapped keys must cover exactly the remaining members',
  'the removed member gets no new key');
select throws_ok(
  $$ select pg_temp.revoke('00000000-0000-0000-0000-0000000000f3', 2,
       array['00000000-0000-0000-0000-0000000000f1']::uuid[], array['\x21']::bytea[]) $$,
  '40001', 'wrapped keys must cover exactly the remaining members',
  'every remaining member gets a new key');
select throws_ok(
  $$ select pg_temp.revoke('00000000-0000-0000-0000-0000000000f3', 2,
       array['00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2']::uuid[], array['\x21']::bytea[]) $$,
  '22023', 'members and wrapped keys differ in length', 'mismatched arrays are rejected');

select throws_ok(
  $$ select pg_temp.revoke('00000000-0000-0000-0000-0000000000f3', 2,
       array['00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2']::uuid[], array['\x21', '\x22']::bytea[], 0) $$,
  '40001', 'the wiki has changes this device has not seen',
  'the rotation point must be the wiki''s last sync id');
select lives_ok(
  $$ select pg_temp.revoke('00000000-0000-0000-0000-0000000000f3', 2,
       array['00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2']::uuid[], array['\x21', '\x22']::bytea[]) $$,
  'the owner removes the viewer and rotates the key');
select is((select key_version from public.wikis), 2, 'the wiki moves to key version 2');
select results_eq(
  $$ select user_id, key_version, wrapped_key from public.wiki_members order by user_id $$,
  $$ values ('00000000-0000-0000-0000-0000000000f1'::uuid, 2, '\x21'::bytea),
            ('00000000-0000-0000-0000-0000000000f2'::uuid, 2, '\x22'::bytea) $$,
  'remaining members hold the new key');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');
select results_eq(
  $$ select key_version, rotated_at_sync_id, prev_key_sealed from public.wiki_key_history $$,
  $$ values (2, 1::bigint, '\x99'::bytea) $$,
  'a member reads the sealed previous key and where the rotation happened');
select throws_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(2)], array['\xbb'::bytea]) $$,
  '40001', 'stale key version', 'a push under the old key is refused');
select lives_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 2, array[pg_temp.k(2)], array['\xbb'::bytea]) $$,
  'a push under the new key succeeds');
select throws_ok(
  $$ insert into public.wiki_key_history (wiki_id, key_version, rotated_at_sync_id, prev_key_sealed) values ((select id from t_wiki), 3, 2, '\x00') $$,
  '42501', null, 'direct inserts into the key history are blocked');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f3');
select is(
  array[(select count(*) from public.wikis), (select count(*) from public.changes),
        (select count(*) from public.wiki_key_history)],
  array[0, 0, 0]::bigint[],
  'the removed member reads nothing');
select throws_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 2, array[pg_temp.k(3)], array['\xcc'::bytea]) $$,
  '42501', null, 'the removed member cannot push');

-- A lapsed owner cannot manage members.
reset role;
update public.entitlements set status = 'canceled' where user_id = '00000000-0000-0000-0000-0000000000f1';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select throws_ok(
  $$ select pg_temp.revoke('00000000-0000-0000-0000-0000000000f2', 3,
       array['00000000-0000-0000-0000-0000000000f1']::uuid[], array['\x31']::bytea[]) $$,
  'PT402', null, 'a lapsed owner cannot remove members');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');
select is((select count(*) from public.wiki_key_history), 0::bigint,
  'the key history follows the owner''s subscription');

select * from finish();
rollback;
