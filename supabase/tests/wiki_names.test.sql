begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'alice@test.local'),
  ('00000000-0000-0000-0000-0000000000f2', 'bob@test.local'),
  ('00000000-0000-0000-0000-0000000000f3', 'eve@test.local');
insert into public.usernames (user_id, username) values
  ('00000000-0000-0000-0000-0000000000f1', 'alice');
insert into public.wikis (id, created_by, slug) values
  ('00000000-0000-0000-0000-00000000b001', '00000000-0000-0000-0000-0000000000f1', 'thesis');
insert into public.wiki_members (wiki_id, user_id, role) values
  ('00000000-0000-0000-0000-00000000b001', '00000000-0000-0000-0000-0000000000f1', 'owner'),
  ('00000000-0000-0000-0000-00000000b001', '00000000-0000-0000-0000-0000000000f2', 'viewer');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select is(
  (select name from public.my_wikis()), null::text,
  'a wiki has no name until a client sets one'
);
select lives_ok(
  $$ select public.set_wiki_name('00000000-0000-0000-0000-00000000b001', '  My Thesis  ') $$,
  'owner sets the name'
);
select is((select name from public.my_wikis()), 'My Thesis', 'my_wikis returns the trimmed name');
select throws_ok(
  $$ select public.set_wiki_name('00000000-0000-0000-0000-00000000b001', repeat('x', 201)) $$,
  '22023', null, 'a name over 200 characters is refused'
);
select throws_ok(
  $$ select public.set_wiki_name('00000000-0000-0000-0000-00000000b001', '   ') $$,
  '22023', null, 'a blank name is refused'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');
select is((select name from public.my_wikis()), 'My Thesis', 'a member sees the name');
select throws_ok(
  $$ select public.set_wiki_name('00000000-0000-0000-0000-00000000b001', 'Mine') $$,
  '42501', null, 'a viewer cannot rename'
);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f3');
select throws_ok(
  $$ select public.set_wiki_name('00000000-0000-0000-0000-00000000b001', 'Mine') $$,
  '42501', null, 'a non-member cannot rename'
);

select * from finish();
rollback;
