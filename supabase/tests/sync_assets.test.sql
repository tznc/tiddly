begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000b1', 'owner@assets.test'),
  ('00000000-0000-0000-0000-0000000000b2', 'viewer@assets.test'),
  ('00000000-0000-0000-0000-0000000000b3', 'outsider@assets.test');
insert into public.entitlements (user_id, status, current_period_end)
  select id, 'active', now() + interval '30 days' from auth.users
  where email like '%@assets.test';

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

select is(
  (select public from storage.buckets where id = 'wiki-assets'),
  false,
  'the asset bucket is private'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
create temp table t_wiki as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
grant select on t_wiki to authenticated;
-- Accepted invites, so the owner can add members (collab_invites.test.sql).
reset role;
insert into public.wiki_invites (wiki_id, invited_by, email, role, accepted_by)
  select w.id, '00000000-0000-0000-0000-0000000000b1', usr.email, v.role, v.id
  from t_wiki w, (values
    ('00000000-0000-0000-0000-0000000000b2'::uuid, 'viewer')) v(id, role)
  join auth.users usr on usr.id = v.id;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000b2', 'viewer', 1, '{}', '{}');

create function pg_temp.obj(p_suffix text) returns text language sql as $$
  select (select id from t_wiki)::text || '/' || repeat(p_suffix, 64)
$$;

select lives_ok(
  $$ insert into storage.objects (bucket_id, name, owner) values ('wiki-assets', pg_temp.obj('a'), auth.uid()) $$,
  'the owner uploads an asset to their wiki'
);
select throws_ok(
  $$ insert into storage.objects (bucket_id, name, owner) values ('wiki-assets', (select id from t_wiki)::text || '/not-a-key', auth.uid()) $$,
  '42501', null,
  'an object name that is not <wiki id>/<64 hex> is refused'
);
select throws_ok(
  $$ insert into storage.objects (bucket_id, name, owner) values ('wiki-assets', 'not-a-uuid/' || repeat('a', 64), auth.uid()) $$,
  '42501', null,
  'an object outside any wiki is refused'
);
select is(
  (select count(*) from storage.objects where bucket_id = 'wiki-assets'),
  1::bigint,
  'the owner reads the asset'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select is(
  (select count(*) from storage.objects where bucket_id = 'wiki-assets'),
  1::bigint,
  'a viewer reads the asset'
);
select throws_ok(
  $$ insert into storage.objects (bucket_id, name, owner) values ('wiki-assets', pg_temp.obj('b'), auth.uid()) $$,
  '42501', null,
  'a viewer cannot upload'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b3');
select is(
  (select count(*) from storage.objects where bucket_id = 'wiki-assets'),
  0::bigint,
  'an outsider reads no assets'
);
select throws_ok(
  $$ insert into storage.objects (bucket_id, name, owner) values ('wiki-assets', pg_temp.obj('c'), auth.uid()) $$,
  '42501', null,
  'an outsider cannot upload into the wiki'
);

select * from finish();
rollback;
