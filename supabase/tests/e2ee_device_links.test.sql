begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000a1', 'me@links.test', now()),
  ('00000000-0000-0000-0000-0000000000a2', 'other@links.test', now());

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;
create function pg_temp.b(p_byte int, p_len int) returns bytea language sql as $$
  select decode(repeat(lpad(to_hex(p_byte), 2, '0'), p_len), 'hex')
$$;

-- The new device asks to be linked.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select lives_ok(
  $$ select public.request_device_link('00000000-0000-0000-0000-00000000c001',
       pg_temp.b(1, 32), pg_temp.b(1, 1184), pg_temp.b(1, 32), pg_temp.b(1, 32)) $$,
  'a new device posts a link request');
select results_eq(
  $$ select id, request_mac, response is null from public.device_link_requests $$,
  $$ values ('00000000-0000-0000-0000-00000000c001'::uuid, pg_temp.b(1, 32), true) $$,
  'the account reads its own pending request');
select throws_ok(
  $$ select public.request_device_link('00000000-0000-0000-0000-00000000c002',
       pg_temp.b(2, 31), pg_temp.b(2, 1184), pg_temp.b(2, 32), pg_temp.b(2, 32)) $$,
  '23514', null, 'malformed keys are refused');
select throws_ok(
  $$ insert into public.device_link_requests (id, user_id, x25519, kem, signing, request_mac)
     values (gen_random_uuid(), auth.uid(), pg_temp.b(3, 32), pg_temp.b(3, 1184), pg_temp.b(3, 32), pg_temp.b(3, 32)) $$,
  '42501', null, 'direct inserts are blocked');

-- Another account sees nothing and cannot answer.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');
select is((select count(*) from public.device_link_requests), 0::bigint, 'another account sees no requests');
select throws_ok(
  $$ select public.answer_device_link('00000000-0000-0000-0000-00000000c001', '\xaa', pg_temp.b(9, 32)) $$,
  '42501', null, 'another account cannot answer');

-- A linked device of the same account answers once.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select lives_ok(
  $$ select public.answer_device_link('00000000-0000-0000-0000-00000000c001', '\xaa', pg_temp.b(4, 32)) $$,
  'a device of the same account answers');
select results_eq(
  $$ select response, response_mac from public.device_link_requests $$,
  $$ values ('\xaa'::bytea, pg_temp.b(4, 32)) $$,
  'the new device reads the answer');
select throws_ok(
  $$ select public.answer_device_link('00000000-0000-0000-0000-00000000c001', '\xbb', pg_temp.b(5, 32)) $$,
  '42501', null, 'an answered request cannot be answered again');

-- Expired requests cannot be answered and are not listed.
reset role;
update public.device_link_requests set expires_at = now() - interval '1 second';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select public.request_device_link('00000000-0000-0000-0000-00000000c003',
  pg_temp.b(6, 32), pg_temp.b(6, 1184), pg_temp.b(6, 32), pg_temp.b(6, 32));
reset role;
update public.device_link_requests set expires_at = now() - interval '1 second'
  where id = '00000000-0000-0000-0000-00000000c003';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select throws_ok(
  $$ select public.answer_device_link('00000000-0000-0000-0000-00000000c003', '\xaa', pg_temp.b(4, 32)) $$,
  '42501', null, 'an expired request cannot be answered');
select is((select count(*) from public.device_link_requests), 0::bigint, 'expired requests are not listed');

select lives_ok($$ select public.delete_device_link('00000000-0000-0000-0000-00000000c001') $$,
  'the new device removes its request once linked');

select * from finish();
rollback;
