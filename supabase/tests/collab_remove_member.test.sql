begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- f1 owns the wiki and pays; f2 is an editor and f3 a viewer. One device each.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000f1', 'owner@remove.test', now()),
  ('00000000-0000-0000-0000-0000000000f2', 'editor@remove.test', now()),
  ('00000000-0000-0000-0000-0000000000f3', 'viewer@remove.test', now());
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000f1', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;
create function pg_temp.b(p_byte int, p_len int) returns bytea language sql as $$
  select decode(repeat(lpad(to_hex(p_byte), 2, '0'), p_len), 'hex')
$$;
create function pg_temp.dev(p_n int) returns uuid language sql as $$
  select ('00000000-0000-0000-0000-0000000000d' || p_n)::uuid
$$;

insert into public.account_identities (user_id, identity_key)
  select id, pg_temp.b(1, 32) from auth.users where email like '%@remove.test';
insert into public.devices (id, user_id, kind, x25519, kem, signing, cert_sig)
  select pg_temp.dev(n), ('00000000-0000-0000-0000-0000000000f' || n)::uuid, 'device',
         pg_temp.b(n, 32), pg_temp.b(n, 1184), pg_temp.b(n, 32), pg_temp.b(n, 64)
  from generate_series(1, 3) n;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
create temp table t_wiki as select public.create_device_wiki(gen_random_uuid(), array[pg_temp.dev(1)], array['\x11'::bytea]) as id;
grant select on t_wiki to authenticated;
reset role;
insert into public.wiki_invites (wiki_id, invited_by, email, role, accepted_by)
  select w.id, '00000000-0000-0000-0000-0000000000f1', u.email, v.role, v.id
  from t_wiki w, (values ('00000000-0000-0000-0000-0000000000f2'::uuid, 'editor'),
                          ('00000000-0000-0000-0000-0000000000f3'::uuid, 'viewer')) v(id, role)
  join auth.users u on u.id = v.id;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000f2', 'editor', 1, array[pg_temp.dev(2)], array['\x12'::bytea]);
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000f3', 'viewer', 1, array[pg_temp.dev(3)], array['\x13'::bytea]);
select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.b(9, 32)], array['\xaa'::bytea]);

-- remove(user, devices of the remaining members, their new wraps)
create function pg_temp.remove(p_user uuid, p_devices uuid[], p_keys bytea[]) returns void language sql as $$
  select public.remove_wiki_member((select id from t_wiki), p_user, 2, 1, p_devices, p_keys, '\x99')
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');
select throws_ok($$ select pg_temp.remove('00000000-0000-0000-0000-0000000000f3', array[pg_temp.dev(1), pg_temp.dev(2)], array['\x21', '\x22']::bytea[]) $$,
  '42501', 'only owners can remove members', 'an editor cannot remove members');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select throws_ok($$ select pg_temp.remove('00000000-0000-0000-0000-0000000000f1', array[pg_temp.dev(2), pg_temp.dev(3)], array['\x22', '\x23']::bytea[]) $$,
  '22023', 'the owner cannot be removed', 'the owner cannot remove themselves');
select throws_ok($$ select pg_temp.remove('00000000-0000-0000-0000-0000000000f3',
    array[pg_temp.dev(1), pg_temp.dev(2), pg_temp.dev(3)], array['\x21', '\x22', '\x23']::bytea[]) $$,
  '40001', 'wrapped keys must cover exactly the live devices of every member', 'the removed member gets no new key');
select is((select count(*) from public.wiki_members where wiki_id = (select id from t_wiki)), 3::bigint,
  'a refused removal changes nothing');
select lives_ok($$ select pg_temp.remove('00000000-0000-0000-0000-0000000000f3', array[pg_temp.dev(1), pg_temp.dev(2)], array['\x21', '\x22']::bytea[]) $$,
  'the owner removes the viewer and rotates the key');
select is((select key_version from public.wikis), 2, 'the wiki moves to key version 2');
select is((select count(*) from public.wiki_key_history), 1::bigint, 'the previous key is kept, sealed under the new one');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f3');
select is(array[(select count(*) from public.wikis), (select count(*) from public.changes),
                (select count(*) from public.wiki_device_keys), (select count(*) from public.wiki_key_history)],
  array[0, 0, 0, 0]::bigint[], 'the removed member reads nothing');
reset role;
select is((select count(*) from public.wiki_device_keys where device_id = pg_temp.dev(3)), 0::bigint,
  'the removed member''s wraps are deleted');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');
select lives_ok($$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 2, array[pg_temp.b(8, 32)], array['\xbb'::bytea]) $$,
  'a remaining editor pushes under the new key');

reset role;
update public.entitlements set status = 'canceled' where user_id = '00000000-0000-0000-0000-0000000000f1';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select throws_ok($$ select public.remove_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000f2', 3, 2,
    array[pg_temp.dev(1)], array['\x31']::bytea[], '\x99') $$,
  'PT402', null, 'a lapsed owner cannot remove members');
reset role;
select is((select count(*) from public.wiki_members where wiki_id = (select id from t_wiki)), 2::bigint,
  'a refused removal keeps the member');

select * from finish();
rollback;
