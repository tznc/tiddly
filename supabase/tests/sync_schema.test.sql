begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'owner@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'editor@test.local'),
  ('00000000-0000-0000-0000-00000000000c', 'viewer@test.local'),
  ('00000000-0000-0000-0000-00000000000d', 'outsider@test.local');
insert into public.entitlements (user_id, status, current_period_end)
  select id, 'active', now() + interval '30 days' from auth.users
  where email like '%@test.local';

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

create function pg_temp.k(p_byte int) returns bytea language sql as $$
  select decode(repeat(lpad(to_hex(p_byte), 2, '0'), 32), 'hex')
$$;

-- Owner creates a wiki and adds an editor and a viewer.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
create temp table t_wiki as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
grant select on t_wiki to authenticated;
-- Accepted invites, so the owner can add members (collab_invites.test.sql).
reset role;
insert into public.wiki_invites (wiki_id, invited_by, email, role, accepted_by)
  select w.id, '00000000-0000-0000-0000-00000000000a', usr.email, v.role, v.id
  from t_wiki w, (values
    ('00000000-0000-0000-0000-00000000000b'::uuid, 'editor'),
    ('00000000-0000-0000-0000-00000000000c'::uuid, 'viewer')) v(id, role)
  join auth.users usr on usr.id = v.id;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');

select lives_ok(
  $$ select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-00000000000b', 'editor', 1, '{}', '{}') $$,
  'owner adds an editor'
);
select lives_ok(
  $$ select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-00000000000c', 'viewer', 1, '{}', '{}') $$,
  'owner adds a viewer'
);

select results_eq(
  $$ select first_sync_id, last_sync_id from public.push_changes(
       (select id from t_wiki), gen_random_uuid(), 1,
       array[pg_temp.k(1), pg_temp.k(2)], array['\xaa'::bytea, '\xbb'::bytea]) $$,
  $$ values (1::bigint, 2::bigint) $$,
  'first push gets sync ids 1..2'
);

-- Editor pushes; ids continue from the wiki counter.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
select results_eq(
  $$ select first_sync_id, last_sync_id from public.push_changes(
       (select id from t_wiki), gen_random_uuid(), 1,
       array[pg_temp.k(3)], array['\xcc'::bytea]) $$,
  $$ values (3::bigint, 3::bigint) $$,
  'editor push continues the sequence'
);
select results_eq(
  $$ select sync_id, payload from public.changes where sync_id > 1 order by sync_id $$,
  $$ values (2::bigint, '\xbb'::bytea), (3::bigint, '\xcc'::bytea) $$,
  'pull after a cursor returns later changes in order'
);
select throws_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 2,
       array[pg_temp.k(4)], array['\xdd'::bytea]) $$,
  '40001', 'stale key version',
  'push with the wrong key version is rejected'
);
select throws_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1,
       array[pg_temp.k(4)], array[]::bytea[]) $$,
  '22023', 'tiddler_keys and payloads differ in length',
  'mismatched arrays are rejected'
);
select throws_ok(
  $$ select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-00000000000d', 'editor', 1, '{}', '{}') $$,
  '42501', 'only owners can add members',
  'editor cannot add members'
);
select throws_ok(
  $$ insert into public.changes (wiki_id, sync_id, tiddler_key, device_id, author_id, key_version, payload)
     values ((select id from t_wiki), 99, pg_temp.k(9), gen_random_uuid(), auth.uid(), 1, '\x00') $$,
  '42501', null,
  'direct inserts into changes are blocked'
);

-- Viewer reads but cannot write.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000c');
select is((select count(*) from public.changes), 3::bigint, 'viewer reads all changes');
select throws_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1,
       array[pg_temp.k(5)], array['\xee'::bytea]) $$,
  '42501', 'not allowed to write to this wiki',
  'viewer cannot push'
);

-- Outsider sees nothing.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000d');
select is((select count(*) from public.changes), 0::bigint, 'outsider reads no changes');
select is((select count(*) from public.wiki_members), 0::bigint, 'outsider reads no members');

select * from finish();
rollback;
