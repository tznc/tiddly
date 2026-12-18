begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000b1', 'owner@rotation.test', now()),
  ('00000000-0000-0000-0000-0000000000b2', 'stranger@rotation.test', now());
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000b1', 'active', now() + interval '30 days'),
  ('00000000-0000-0000-0000-0000000000b2', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;
create function pg_temp.b(p_byte int, p_len int) returns bytea language sql as $$
  select decode(repeat(lpad(to_hex(p_byte), 2, '0'), p_len), 'hex')
$$;
create function pg_temp.k(p_byte int) returns bytea language sql as $$ select pg_temp.b(p_byte, 32) $$;

-- Owner: recovery device ...a0, laptop ...a1, old phone ...a2.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select public.publish_identity(pg_temp.b(1, 32), '00000000-0000-0000-0000-0000000000a0',
  pg_temp.b(2, 32), pg_temp.b(2, 1184), pg_temp.b(2, 32), pg_temp.b(2, 64), '\xbb', '{"alg":"recovery-key-v1"}');
select public.register_device('00000000-0000-0000-0000-0000000000a1', 'device', pg_temp.b(3, 32), pg_temp.b(3, 1184), pg_temp.b(3, 32), pg_temp.b(3, 64));
select public.register_device('00000000-0000-0000-0000-0000000000a2', 'device', pg_temp.b(4, 32), pg_temp.b(4, 1184), pg_temp.b(4, 32), pg_temp.b(4, 64));
create temp table t_wiki as select public.create_device_wiki('00000000-0000-0000-0000-0000000000f1',
  array['00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2']::uuid[],
  array['\x10', '\x11', '\x12']::bytea[]) as id;
grant select on t_wiki to authenticated;
select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(1)], array['\xaa'::bytea]);

-- rotate(version, last sync id seen, devices, wraps)
create function pg_temp.rotate(p_version int, p_last bigint, p_devices uuid[], p_keys bytea[]) returns void language sql as $$
  select public.rotate_wiki_key((select id from t_wiki), p_version, p_last, p_devices, p_keys, '\x99')
$$;

-- Unlinking the old phone.
select throws_ok($$ select public.revoke_device('00000000-0000-0000-0000-0000000000a0') $$,
  '22023', 'the recovery device cannot be unlinked', 'the recovery device stays');
select lives_ok($$ select public.revoke_device('00000000-0000-0000-0000-0000000000a2') $$, 'the owner unlinks the old phone');
select ok((select revoked_at is not null from public.devices where id = '00000000-0000-0000-0000-0000000000a2'),
  'the phone is marked unlinked');
select is((select count(*) from public.wiki_device_keys where device_id = '00000000-0000-0000-0000-0000000000a2'),
  0::bigint, 'the phone''s wraps are deleted');

-- Rotation must cover exactly the live devices of every member.
select throws_ok($$ select pg_temp.rotate(2, 1,
    array['00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2']::uuid[],
    array['\x20', '\x21', '\x22']::bytea[]) $$,
  '40001', 'wrapped keys must cover exactly the live devices of every member', 'the unlinked phone gets no new key');
select throws_ok($$ select pg_temp.rotate(2, 1, array['00000000-0000-0000-0000-0000000000a1']::uuid[], array['\x21']::bytea[]) $$,
  '40001', 'wrapped keys must cover exactly the live devices of every member', 'the recovery device cannot be left out');
select throws_ok($$ select pg_temp.rotate(3, 1,
    array['00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-0000000000a1']::uuid[], array['\x20', '\x21']::bytea[]) $$,
  '40001', 'stale key version', 'the new version must follow the current one');
select throws_ok($$ select pg_temp.rotate(2, 0,
    array['00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-0000000000a1']::uuid[], array['\x20', '\x21']::bytea[]) $$,
  '40001', 'the wiki has changes this device has not seen', 'the rotation point must be the last sync id');
select lives_ok($$ select pg_temp.rotate(2, 1,
    array['00000000-0000-0000-0000-0000000000a0', '00000000-0000-0000-0000-0000000000a1']::uuid[], array['\x20', '\x21']::bytea[]) $$,
  'the owner rotates the key to the remaining devices');
select results_eq(
  $$ select device_id, wrapped_key from public.wiki_device_keys where key_version = 2 order by device_id $$,
  $$ values ('00000000-0000-0000-0000-0000000000a0'::uuid, '\x20'::bytea), ('00000000-0000-0000-0000-0000000000a1'::uuid, '\x21'::bytea) $$,
  'the remaining devices hold the new key');
select results_eq(
  $$ select key_version, rotated_at_sync_id, prev_key_sealed from public.wiki_key_history $$,
  $$ values (2, 1::bigint, '\x99'::bytea) $$,
  'the history records the sealed previous key and where the rotation happened');
select throws_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(2)], array['\xbb'::bytea]) $$,
  '40001', 'stale key version', 'a push under the old key is refused');
select throws_ok($$ select public.add_device_wraps((select id from t_wiki), 2,
    array['00000000-0000-0000-0000-0000000000a2']::uuid[], array['\x32']::bytea[]) $$,
  '42501', null, 'an unlinked device cannot get a key again');

-- Another account.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select throws_ok($$ select public.revoke_device('00000000-0000-0000-0000-0000000000a1') $$,
  '42501', null, 'another account cannot unlink the owner''s device');
select throws_ok($$ select pg_temp.rotate(3, 1, array[]::uuid[], array[]::bytea[]) $$,
  '42501', null, 'a non-member cannot rotate the key');
select is((select count(*) from public.wiki_key_history), 0::bigint, 'a non-member reads no key history');

select * from finish();
rollback;
