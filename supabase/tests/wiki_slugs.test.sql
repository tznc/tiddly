begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1', 'alice@test.local'),
  ('00000000-0000-0000-0000-0000000000d2', 'bob@test.local'),
  ('00000000-0000-0000-0000-0000000000d3', 'eve@test.local');

insert into public.usernames (user_id, username) values
  ('00000000-0000-0000-0000-0000000000d1', 'alice'),
  ('00000000-0000-0000-0000-0000000000d2', 'bob');

insert into public.wikis (id, created_by) values
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000d1'),
  ('00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-0000000000d1');
insert into public.wiki_members (wiki_id, user_id, role, key_version, wrapped_key) values
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000d1', 'owner', 1, '\x00'),
  ('00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-0000000000d1', 'owner', 1, '\x00'),
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000d2', 'viewer', 1, '\x00');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

-- Default slugs.
select is(
  (select slug from public.wikis where id = '00000000-0000-0000-0000-00000000e001'),
  'wiki-00000000e001', 'a new wiki gets wiki-<last 12 hex of its id>'
);
select throws_ok(
  $$ update public.wikis set slug = 'Bad Slug' where id = '00000000-0000-0000-0000-00000000e001' $$,
  '23514', null, 'invalid slug is refused'
);

-- Availability and rename.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select ok(public.slug_available('thesis'), 'unused slug is available');
select ok(not public.slug_available('wiki-00000000e001'), 'own used slug is not available');
select ok(not public.slug_available('Not-Valid'), 'invalid slug is not available');
select is(public.rename_wiki('00000000-0000-0000-0000-00000000e001', 'thesis'), 'thesis', 'owner renames');
select throws_ok(
  $$ select public.rename_wiki('00000000-0000-0000-0000-00000000e002', 'thesis') $$,
  '23505', null, 'slug already used by another own wiki'
);
select throws_ok(
  $$ select public.rename_wiki('00000000-0000-0000-0000-00000000e002', 'wiki-00000000e001') $$,
  '23505', null, 'old slug stays reserved for its wiki while it redirects'
);
select ok(not public.slug_available('wiki-00000000e001'), 'redirecting slug is not available');
select throws_ok(
  $$ select public.rename_wiki('00000000-0000-0000-0000-00000000e001', '-bad') $$,
  '22023', null, 'invalid slug is refused by rename'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d2');
select throws_ok(
  $$ select public.rename_wiki('00000000-0000-0000-0000-00000000e001', 'mine') $$,
  '42501', null, 'viewer cannot rename'
);

-- Resolution.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select results_eq(
  $$ select wiki_id, role, username, slug from public.resolve_wiki('alice', 'thesis') $$,
  $$ values ('00000000-0000-0000-0000-00000000e001'::uuid, 'owner'::text, 'alice'::text, 'thesis'::text) $$,
  'owner resolves by username and slug'
);
select results_eq(
  $$ select wiki_id, slug from public.resolve_wiki('ALICE', 'wiki-00000000e001') $$,
  $$ values ('00000000-0000-0000-0000-00000000e001'::uuid, 'thesis'::text) $$,
  'old slug resolves to the wiki with its current slug'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d2');
select results_eq(
  $$ select role from public.resolve_wiki('alice', 'thesis') $$,
  $$ values ('viewer'::text) $$,
  'member gets their role'
);
select is_empty(
  $$ select * from public.resolve_wiki('alice', 'wiki-00000000e002') $$,
  'non-member gets nothing for an existing wiki'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d3');
select is_empty($$ select * from public.resolve_wiki('alice', 'thesis') $$, 'outsider gets nothing');
select is_empty($$ select * from public.resolve_wiki('nobody', 'thesis') $$, 'unknown user gets nothing');

-- Username redirects are followed.
reset role;
insert into public.username_redirects (old_username, user_id, expires_at)
  values ('alyce', '00000000-0000-0000-0000-0000000000d1', now() + interval '1 day');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select results_eq(
  $$ select username, slug from public.resolve_wiki('alyce', 'thesis') $$,
  $$ values ('alice'::text, 'thesis'::text) $$,
  'old username resolves to the current one'
);

-- Expired redirects stop working and free the slug.
reset role;
update public.wiki_slug_redirects set expires_at = now() - interval '1 second';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is_empty(
  $$ select * from public.resolve_wiki('alice', 'wiki-00000000e001') $$,
  'expired slug redirect no longer resolves'
);
select ok(public.slug_available('wiki-00000000e001'), 'expired redirect frees the slug');

-- Renaming back to one's own redirecting slug ends that redirect.
select is(public.rename_wiki('00000000-0000-0000-0000-00000000e001', 'wiki-00000000e001'), 'wiki-00000000e001', 'rename back');
select is(public.rename_wiki('00000000-0000-0000-0000-00000000e001', 'wiki-00000000e001'), 'wiki-00000000e001', 'renaming to the same slug is a no-op');

-- Direct access is closed.
select throws_ok(
  $$ update public.wikis set slug = 'direct' where id = '00000000-0000-0000-0000-00000000e001' $$,
  '42501', null, 'clients cannot update wikis directly'
);
select throws_ok($$ select * from public.wiki_slug_redirects $$, '42501', null, 'clients cannot read slug redirects');

reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok($$ select * from public.resolve_wiki('alice', 'thesis') $$, '42501', null, 'anon cannot resolve');

select * from finish();
rollback;
