begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'alice@test.local'),
  ('00000000-0000-0000-0000-0000000000f2', 'bob@test.local'),
  ('00000000-0000-0000-0000-0000000000f3', 'eve@test.local');
insert into public.usernames (user_id, username) values
  ('00000000-0000-0000-0000-0000000000f1', 'alice');

insert into public.wikis (id, created_by, slug, last_sync_id) values
  ('00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-0000000000f1', 'thesis', 2),
  ('00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-0000000000f1', 'notes', 0);
insert into public.wiki_members (wiki_id, user_id, role, key_version, wrapped_key) values
  ('00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-0000000000f1', 'owner', 1, '\x01'),
  ('00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-0000000000f1', 'owner', 1, '\x02'),
  ('00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-0000000000f2', 'editor', 1, '\x03');
insert into public.changes (wiki_id, sync_id, tiddler_key, device_id, author_id, key_version, payload, created_at) values
  ('00000000-0000-0000-0000-00000000a001', 1, decode(repeat('00', 32), 'hex'), gen_random_uuid(),
   '00000000-0000-0000-0000-0000000000f1', 1, decode(repeat('ab', 100), 'hex'), '2026-12-01'),
  ('00000000-0000-0000-0000-00000000a001', 2, decode(repeat('01', 32), 'hex'), gen_random_uuid(),
   '00000000-0000-0000-0000-0000000000f2', 1, decode(repeat('ab', 50), 'hex'), '2026-12-02');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

-- Encrypted wiki names.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');
select lives_ok(
  $$ select public.set_wiki_metadata('00000000-0000-0000-0000-00000000a001', 1, '\xdeadbeef') $$,
  'editor sets the encrypted name'
);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f3');
select throws_ok(
  $$ select public.set_wiki_metadata('00000000-0000-0000-0000-00000000a001', 1, '\x00') $$,
  '42501', null, 'non-member cannot set metadata'
);
select is_empty($$ select * from public.wiki_metadata $$, 'non-member reads no metadata');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select throws_ok(
  $$ select public.set_wiki_metadata('00000000-0000-0000-0000-00000000a001', 2, '\x00') $$,
  '40001', null, 'stale key version is refused'
);
select throws_ok(
  $$ select public.set_wiki_metadata('00000000-0000-0000-0000-00000000a001', 1, decode(repeat('00', 5000), 'hex')) $$,
  '22023', null, 'oversized metadata is refused'
);
select is((select ciphertext from public.wiki_metadata), '\xdeadbeef'::bytea, 'member reads metadata');
select throws_ok(
  $$ insert into public.wiki_metadata (wiki_id, key_version, ciphertext) values ('00000000-0000-0000-0000-00000000a002', 1, '\x00') $$,
  '42501', null, 'direct writes are refused'
);

-- my_wikis.
select results_eq(
  $$ select wiki_id, slug, role, owner_username, metadata, wrapped_key, last_change_at
     from public.my_wikis() order by slug $$,
  $$ values
     ('00000000-0000-0000-0000-00000000a002'::uuid, 'notes'::text, 'owner'::text, 'alice'::text, null::bytea, '\x02'::bytea, null::timestamptz),
     ('00000000-0000-0000-0000-00000000a001'::uuid, 'thesis'::text, 'owner'::text, 'alice'::text, '\xdeadbeef'::bytea, '\x01'::bytea, '2026-12-02'::timestamptz) $$,
  'owner lists their wikis with name, key and last change'
);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');
select results_eq(
  $$ select slug, role, owner_username from public.my_wikis() $$,
  $$ values ('thesis'::text, 'editor'::text, 'alice'::text) $$,
  'member lists shared wikis with the owner username'
);

-- sync_usage counts only owned wikis.
select results_eq(
  $$ select count(*) from public.sync_usage() $$, $$ values (0::bigint) $$,
  'editor owns nothing'
);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select results_eq(
  $$ select wiki_id, change_bytes, asset_bytes from public.sync_usage() order by change_bytes $$,
  $$ values ('00000000-0000-0000-0000-00000000a002'::uuid, 0::bigint, 0::bigint),
            ('00000000-0000-0000-0000-00000000a001'::uuid, 150::bigint, 0::bigint) $$,
  'owner sees bytes per wiki'
);

-- leave_wiki and delete_wiki.
select throws_ok(
  $$ select public.leave_wiki('00000000-0000-0000-0000-00000000a001') $$,
  '22023', null, 'owner cannot leave'
);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');
select throws_ok(
  $$ select public.delete_wiki('00000000-0000-0000-0000-00000000a001') $$,
  '42501', null, 'editor cannot delete'
);
select lives_ok($$ select public.leave_wiki('00000000-0000-0000-0000-00000000a001') $$, 'editor leaves');
select is_empty($$ select * from public.my_wikis() $$, 'left wiki is gone from the list');
select throws_ok(
  $$ select public.leave_wiki('00000000-0000-0000-0000-00000000a001') $$,
  '42501', null, 'non-member cannot leave'
);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select lives_ok($$ select public.delete_wiki('00000000-0000-0000-0000-00000000a001') $$, 'owner deletes');
reset role;
select is(
  (select count(*) from public.changes where wiki_id = '00000000-0000-0000-0000-00000000a001'),
  0::bigint, 'changes go with the wiki'
);
select is(
  (select count(*) from public.wiki_metadata), 0::bigint, 'metadata goes with the wiki'
);

select * from finish();
rollback;
