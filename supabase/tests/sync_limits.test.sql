begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'owner@limits.test'),
  ('00000000-0000-0000-0000-0000000000e2', 'editor@limits.test');
insert into public.entitlements (user_id, status, current_period_end)
  select id, 'active', now() + interval '30 days' from auth.users
  where email like '%@limits.test';

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

create function pg_temp.k(p_byte int) returns bytea language sql as $$
  select decode(repeat(lpad(to_hex(p_byte), 2, '0'), 32), 'hex')
$$;

-- Owner creates a wiki, adds an editor, and both push.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
create temp table t_wiki as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
grant select on t_wiki to authenticated;
-- Accepted invites, so the owner can add members (collab_invites.test.sql).
reset role;
insert into public.wiki_invites (wiki_id, invited_by, email, role, accepted_by)
  select w.id, '00000000-0000-0000-0000-0000000000e1', usr.email, v.role, v.id
  from t_wiki w, (values
    ('00000000-0000-0000-0000-0000000000e2'::uuid, 'editor')) v(id, role)
  join auth.users usr on usr.id = v.id;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000e2', 'editor', 1, '{}', '{}');
create temp table t_other as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
grant select on t_other to authenticated;
select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(1)], array['\xaa'::bytea]);

select throws_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1,
       array[pg_temp.k(2)], array[convert_to(repeat('x', 10 * 1024 * 1024 + 1), 'UTF8')]) $$,
  '22023', 'change payload is too large',
  'a payload over 10 MiB is rejected'
);
select throws_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1,
       array_fill(pg_temp.k(3), array[501]), array_fill('\xaa'::bytea, array[501])) $$,
  '22023', 'too many changes in one push',
  'a push of more than 500 changes is rejected'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e2');
select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(4)], array['\xbb'::bytea]);

-- Deleting the editor's account keeps the changes they wrote in the shared wiki.
reset role;
select lives_ok(
  $$ delete from auth.users where id = '00000000-0000-0000-0000-0000000000e2' $$,
  'an editor who pushed changes can delete their account'
);
select is(
  (select count(*) from public.changes where wiki_id = (select id from t_wiki)),
  2::bigint,
  'the deleted editor''s changes stay in the wiki'
);

-- Deleting the owner's account removes the wikis they created.
select lives_ok(
  $$ delete from auth.users where id = '00000000-0000-0000-0000-0000000000e1' $$,
  'an owner with wikis and changes can delete their account'
);
select is(
  (select count(*) from public.wikis where id in ((select id from t_wiki), (select id from t_other))),
  0::bigint,
  'the owner''s wikis are deleted with the account'
);

select has_index('public', 'changes', 'changes_author_idx', 'changes.author_id is indexed for account deletion');

select * from finish();
rollback;
