begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

-- e1 pays and owns a wiki; e2 is another account.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000e1', 'owner@devices.test', now()),
  ('00000000-0000-0000-0000-0000000000e2', 'other@devices.test', now());
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000e1', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;
create function pg_temp.b(p_byte int, p_len int) returns bytea language sql as $$
  select decode(repeat(lpad(to_hex(p_byte), 2, '0'), p_len), 'hex')
$$;
-- register_device(id, kind, x25519, kem, signing, cert signature)
create function pg_temp.device(p_id uuid, p_byte int, p_kind text default 'device') returns void language sql as $$
  select public.register_device(p_id, p_kind, pg_temp.b(p_byte, 32), pg_temp.b(p_byte, 1184), pg_temp.b(p_byte, 32), pg_temp.b(p_byte, 64))
$$;

-- Identity setup publishes the identity key, the recovery device and the backup together.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select lives_ok(
  $$ select public.publish_identity(pg_temp.b(1, 32), '00000000-0000-0000-0000-00000000aaa0',
       pg_temp.b(2, 32), pg_temp.b(2, 1184), pg_temp.b(2, 32), pg_temp.b(2, 64), '\xbb', '{"alg":"recovery-key-v1"}') $$,
  'identity, recovery device and backup publish together');
select lives_ok(
  $$ select public.publish_identity(pg_temp.b(1, 32), '00000000-0000-0000-0000-00000000aaa0',
       pg_temp.b(2, 32), pg_temp.b(2, 1184), pg_temp.b(2, 32), pg_temp.b(2, 64), '\xcc', '{"alg":"recovery-key-v1"}') $$,
  'a retry with the same identity replaces the backup');
select throws_ok(
  $$ select public.publish_identity(pg_temp.b(9, 32), '00000000-0000-0000-0000-00000000aaa9',
       pg_temp.b(2, 32), pg_temp.b(2, 1184), pg_temp.b(2, 32), pg_temp.b(2, 64), '\xdd', '{"alg":"recovery-key-v1"}') $$,
  '23505', 'an identity is already set up for this account', 'a second identity is refused');
select is((select kind from public.devices where id = '00000000-0000-0000-0000-00000000aaa0'), 'recovery',
  'the recovery backup is a device of kind recovery');
-- A retry after a lost response brings a new recovery device; it replaces the old one.
select public.publish_identity(pg_temp.b(1, 32), '00000000-0000-0000-0000-00000000aab0',
  pg_temp.b(12, 32), pg_temp.b(12, 1184), pg_temp.b(12, 32), pg_temp.b(12, 64), '\xcd', '{"alg":"recovery-key-v1"}');
select results_eq(
  $$ select id from public.devices where kind = 'recovery' and user_id = auth.uid() $$,
  $$ values ('00000000-0000-0000-0000-00000000aab0'::uuid) $$,
  'a retried setup replaces the recovery device to match the new backup');
select public.publish_identity(pg_temp.b(1, 32), '00000000-0000-0000-0000-00000000aaa0',
  pg_temp.b(2, 32), pg_temp.b(2, 1184), pg_temp.b(2, 32), pg_temp.b(2, 64), '\xcc', '{"alg":"recovery-key-v1"}');

select lives_ok($$ select pg_temp.device('00000000-0000-0000-0000-00000000aaa1', 3) $$, 'a device registers itself');
select lives_ok($$ select pg_temp.device('00000000-0000-0000-0000-00000000aaa1', 3) $$, 'registering again with the same keys is harmless');
select throws_ok($$ select pg_temp.device('00000000-0000-0000-0000-00000000aaa1', 13) $$,
  '23505', 'this device id is taken', 'another device cannot take a registered id');
select throws_ok($$ select pg_temp.device('00000000-0000-0000-0000-00000000aaa2', 4, 'recovery') $$,
  '22023', null, 'only identity setup creates the recovery device');
select throws_ok($$ select public.register_device('00000000-0000-0000-0000-00000000aaa3', 'device',
  pg_temp.b(5, 31), pg_temp.b(5, 1184), pg_temp.b(5, 32), pg_temp.b(5, 64)) $$,
  '23514', null, 'malformed device keys are refused');
select throws_ok($$ insert into public.devices (id, user_id, kind, x25519, kem, signing, cert_sig)
  values ('00000000-0000-0000-0000-00000000aaa4', auth.uid(), 'device', pg_temp.b(6, 32), pg_temp.b(6, 1184), pg_temp.b(6, 32), pg_temp.b(6, 64)) $$,
  '42501', null, 'direct inserts into devices are blocked');

-- A wiki starts with its key wrapped to every live device of the owner.
create temp table t_wiki (id uuid);
grant all on t_wiki to authenticated;
select throws_ok(
  $$ select public.create_device_wiki(gen_random_uuid(), array['00000000-0000-0000-0000-00000000aaa1']::uuid[], array['\x11']::bytea[]) $$,
  '40001', 'wrapped keys must cover exactly your devices', 'the recovery device cannot be left out');
select lives_ok(
  $$ insert into t_wiki select public.create_device_wiki('00000000-0000-0000-0000-0000000000f0',
       array['00000000-0000-0000-0000-00000000aaa0', '00000000-0000-0000-0000-00000000aaa1']::uuid[],
       array['\x10', '\x11']::bytea[]) $$,
  'the owner creates a wiki wrapped to the recovery device and this device');
select results_eq(
  $$ select device_id, key_version, wrapped_key from public.wiki_device_keys order by device_id $$,
  $$ values ('00000000-0000-0000-0000-00000000aaa0'::uuid, 1, '\x10'::bytea),
            ('00000000-0000-0000-0000-00000000aaa1'::uuid, 1, '\x11'::bytea) $$,
  'the owner reads the wraps of their devices');
select is((select id from t_wiki), '00000000-0000-0000-0000-0000000000f0'::uuid, 'the wiki has the id the client chose');

-- A new device gets a wrap from any device that already holds the key.
select pg_temp.device('00000000-0000-0000-0000-00000000aaa5', 7);
select throws_ok(
  $$ select public.add_device_wraps((select id from t_wiki), 2,
       array['00000000-0000-0000-0000-00000000aaa5']::uuid[], array['\x15']::bytea[]) $$,
  '40001', 'stale key version', 'a wrap for another key version is refused');
select lives_ok(
  $$ select public.add_device_wraps((select id from t_wiki), 1,
       array['00000000-0000-0000-0000-00000000aaa5']::uuid[], array['\x15']::bytea[]) $$,
  'the owner adds a wrap for their new device');
select throws_ok(
  $$ select public.add_device_wraps((select id from t_wiki), 1,
       array['00000000-0000-0000-0000-00000000aaa5']::uuid[], array['\x99']::bytea[]) $$,
  '23505', null, 'an existing wrap is never replaced');

-- Another account.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e2');
select lives_ok($$ select public.publish_identity(pg_temp.b(8, 32), '00000000-0000-0000-0000-00000000bbb0',
  pg_temp.b(8, 32), pg_temp.b(8, 1184), pg_temp.b(8, 32), pg_temp.b(8, 64), '\xee', '{"alg":"recovery-key-v1"}') $$,
  'another account sets up its identity');
select is((select count(*) from public.devices where user_id = '00000000-0000-0000-0000-0000000000e1'), 3::bigint,
  'device public keys are readable by other accounts, for sharing');
select is((select count(*) from public.wiki_device_keys), 0::bigint, 'another account reads no wraps');
select throws_ok(
  $$ select public.add_device_wraps((select id from t_wiki), 1,
       array['00000000-0000-0000-0000-00000000bbb0']::uuid[], array['\x16']::bytea[]) $$,
  '42501', null, 'a non-member cannot add wraps');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select throws_ok(
  $$ select public.add_device_wraps((select id from t_wiki), 1,
       array['00000000-0000-0000-0000-00000000bbb0']::uuid[], array['\x16']::bytea[]) $$,
  '42501', 'device does not belong to a member of this wiki', 'a member cannot wrap to an outsider''s device');
select is((select identity_key from public.account_identities where user_id = '00000000-0000-0000-0000-0000000000e2'),
  pg_temp.b(8, 32), 'identity keys are readable by other accounts');

select * from finish();
rollback;
