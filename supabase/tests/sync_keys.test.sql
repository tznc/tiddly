begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c1', 'keys@test.local');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');

select throws_ok(
  $$ select public.publish_user_keys(decode(repeat('01', 32), 'hex'), '\xaa', null) $$,
  '23502', null,
  'a key setup without a backup is rejected'
);
select is((select count(*) from public.user_public_keys), 0::bigint,
  'a rejected setup publishes no public key');

select lives_ok(
  $$ select public.publish_user_keys(decode(repeat('01', 32), 'hex'), '\xaa', '{"alg":"argon2id"}') $$,
  'the public key and backup are published together'
);
select lives_ok(
  $$ select public.publish_user_keys(decode(repeat('01', 32), 'hex'), '\xbb', '{"alg":"argon2id"}') $$,
  'retrying with the same public key succeeds'
);
select throws_ok(
  $$ select public.publish_user_keys(decode(repeat('02', 32), 'hex'), '\xcc', '{"alg":"argon2id"}') $$,
  '23505', 'keys are already set up for this account',
  'a different public key cannot replace the published one'
);

select * from finish();
rollback;
