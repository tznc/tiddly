begin;
create extension if not exists pgtap with schema extensions;
select plan(3);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'free@names.test');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

-- Usernames are free; begin_publish enforces the paid subscription.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select lives_ok($$ select public.claim_username('freebie') $$, 'a free user can claim a username');
select is((select username from public.usernames), 'freebie', 'the name is recorded');

reset role;
set local role anon;
select throws_ok($$ select public.claim_username('anonymous') $$, '42501', null, 'anonymous callers cannot claim');

select * from finish();
rollback;
