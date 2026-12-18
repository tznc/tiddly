begin;
create extension if not exists pgtap with schema extensions;
select plan(9);
set constraints all deferred;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000c1', 'me@log.test', now()),
  ('00000000-0000-0000-0000-0000000000c2', 'other@log.test', now());

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;
create function pg_temp.b(p_byte int, p_len int) returns bytea language sql as $$
  select decode(repeat(lpad(to_hex(p_byte), 2, '0'), p_len), 'hex')
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select public.publish_identity(pg_temp.b(1, 32), '00000000-0000-0000-0000-0000000000d0',
  pg_temp.b(2, 32), pg_temp.b(2, 1184), pg_temp.b(2, 32), pg_temp.b(2, 64), '\xbb', '{"alg":"recovery-key-v1"}');
set constraints all immediate;
select is((select count(*) from public.key_log where user_id = auth.uid()), 1::bigint,
  'publishing an identity appends one leaf');
select is((select leaf from public.key_log where user_id = auth.uid()),
  public.key_log_leaf(auth.uid()), 'the leaf is the account''s current state');

select public.register_device('00000000-0000-0000-0000-0000000000d1', 'device',
  pg_temp.b(3, 32), pg_temp.b(3, 1184), pg_temp.b(3, 32), pg_temp.b(3, 64));
set constraints all immediate;
select is((select count(*) from public.key_log where user_id = auth.uid()), 2::bigint,
  'linking a device appends a leaf');
select public.register_device('00000000-0000-0000-0000-0000000000d1', 'device',
  pg_temp.b(3, 32), pg_temp.b(3, 1184), pg_temp.b(3, 32), pg_temp.b(3, 64));
set constraints all immediate;
select is((select count(*) from public.key_log where user_id = auth.uid()), 2::bigint,
  'a retry that changes nothing appends nothing');
select public.revoke_device('00000000-0000-0000-0000-0000000000d1');
set constraints all immediate;
select is((select count(*) from public.key_log where user_id = auth.uid()), 3::bigint,
  'unlinking a device appends a leaf');
select isnt((select leaf from public.key_log where user_id = auth.uid() order by seq desc limit 1),
  (select leaf from public.key_log where user_id = auth.uid() order by seq limit 1 offset 1),
  'the leaf changes with the device list');

select throws_ok($$ update public.key_log set leaf = '\x00' $$, '42501', null, 'the log cannot be edited');
select throws_ok($$ delete from public.key_log $$, '42501', null, 'the log cannot be truncated');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2');
select is((select count(*) from public.key_log), 3::bigint, 'every signed-in account reads the whole log');

select * from finish();
rollback;
