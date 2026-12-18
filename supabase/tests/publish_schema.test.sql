begin;
create extension if not exists pgtap with schema extensions;
select plan(26);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000b1', 'alice@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'bob@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'free@test.local');

insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000b1', 'active', now() + interval '30 days'),
  ('00000000-0000-0000-0000-0000000000b2', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

-- Username rules.
select ok(public.is_valid_username('alice'), 'lowercase letters are valid');
select ok(public.is_valid_username('a-1-b'), 'single inner hyphens are valid');
select ok(not public.is_valid_username('ab'), 'shorter than 3 is invalid');
select ok(not public.is_valid_username(repeat('a', 31)), 'longer than 30 is invalid');
select ok(not public.is_valid_username('-ab'), 'leading hyphen is invalid');
select ok(not public.is_valid_username('a--b'), 'double hyphen is invalid');
select ok(not public.is_valid_username('admin'), 'reserved name is invalid');

-- Claiming.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b3');
select throws_ok($$ select public.claim_username('freebie') $$, 'PT402', null, 'free user cannot claim');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select lives_ok($$ select public.claim_username('Alice') $$, 'paid user claims a name');
select is((select username from public.usernames), 'alice', 'name is stored lowercase');
select throws_ok($$ select public.claim_username('www') $$, '22023', null, 'reserved name is refused');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select throws_ok($$ select public.claim_username('ALICE') $$, '23505', null, 'taken name is refused, case-insensitively');
select is((select count(*) from public.usernames), 0::bigint, 'users see only their own username row');
select throws_ok(
  $$ insert into public.usernames (user_id, username) values (auth.uid(), 'bobby') $$,
  '42501', null, 'direct inserts are refused'
);
select lives_ok($$ select public.claim_username('bob') $$, 'second user claims a name');

-- Published wikis: rows are written by the service role only.
reset role;
insert into public.published_wikis (id, owner_id, slug, mode, current_version) values
  ('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000b1', 'notes', 'static', 'v1'),
  ('00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-0000000000b2', 'notes', 'interactive', null);
select throws_ok(
  $$ insert into public.published_wikis (owner_id, slug, mode) values ('00000000-0000-0000-0000-0000000000b1', 'Bad Slug', 'static') $$,
  '23514', null, 'invalid slug is refused'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select is((select count(*) from public.published_wikis), 1::bigint, 'owners see only their own published wikis');
select throws_ok(
  $$ update public.published_wikis set current_version = 'evil' $$,
  '42501', null, 'owners cannot change publish state directly'
);

-- Resolution for the serving Worker (anon).
set local role anon;
select is(
  (select current_version from public.resolve_published('alice', 'notes')),
  'v1', 'anon resolves a published wiki'
);
select is(
  (select count(*) from public.resolve_published('bob', 'notes')),
  0::bigint, 'a wiki with no live version does not resolve'
);

-- Rename: once per 30 days, old name redirects for 90 days and stays reserved.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
reset role;
update public.usernames set changed_at = now() - interval '31 days'
  where user_id = '00000000-0000-0000-0000-0000000000b1';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select lives_ok($$ select public.claim_username('alicia') $$, 'rename after 30 days');
select throws_ok($$ select public.claim_username('alyssa') $$, 'PT429', null, 'second rename within 30 days is refused');

set local role anon;
select is(
  (select redirect_to from public.resolve_published('alice', 'notes')),
  'alicia', 'old name redirects to the new one'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
reset role;
update public.usernames set changed_at = now() - interval '31 days'
  where user_id = '00000000-0000-0000-0000-0000000000b2';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select throws_ok($$ select public.claim_username('alice') $$, '23505', null, 'redirecting name cannot be claimed');

reset role;
update public.username_redirects set expires_at = now() - interval '1 second';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select lives_ok($$ select public.claim_username('alice') $$, 'expired redirect frees the name');

-- A lapsed subscription takes the site offline.
reset role;
update public.entitlements set status = 'canceled' where user_id = '00000000-0000-0000-0000-0000000000b1';
set local role anon;
select is(
  (select count(*) from public.resolve_published('alicia', 'notes')),
  0::bigint, 'a lapsed owner''s wiki does not resolve'
);

select * from finish();
rollback;
