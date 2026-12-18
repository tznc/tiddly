begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000b1', 'owner@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'outsider@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'lapsed@test.local');

insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000b1', 'active', now() + interval '30 days'),
  ('00000000-0000-0000-0000-0000000000b2', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid, p_topic text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  select set_config('realtime.topic', p_topic, true);
  set local role authenticated;
$$;

create function pg_temp.k(p_byte int) returns bytea language sql as $$
  select decode(repeat(lpad(to_hex(p_byte), 2, '0'), 32), 'hex')
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1', null);
create temp table t_wiki as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
grant select on t_wiki to authenticated;
-- Accepted invites, so the owner can add members (collab_invites.test.sql).
reset role;
insert into public.wiki_invites (wiki_id, invited_by, email, role, accepted_by)
  select w.id, '00000000-0000-0000-0000-0000000000b1', usr.email, v.role, v.id
  from t_wiki w, (values
    ('00000000-0000-0000-0000-0000000000b3'::uuid, 'editor')) v(id, role)
  join auth.users usr on usr.id = v.id;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1', null);
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000b3', 'editor', 1, '{}', '{}');
select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1,
  array[pg_temp.k(1), pg_temp.k(2)], array['\xaa'::bytea, '\xbb'::bytea]);
select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1,
  array[pg_temp.k(3)], array['\xcc'::bytea]);

reset role;
create temp table t_topic as select 'wiki:' || id::text as topic from t_wiki;
grant select on t_topic to authenticated;

select results_eq(
  $$ select event, payload->>'last_sync_id', private from realtime.messages
     where topic = (select topic from t_topic) order by inserted_at, id $$,
  $$ values ('changes'::text, '2'::text, true), ('changes', '3', true) $$,
  'each push broadcasts its last sync id once, on a private wiki topic'
);
select is(
  (select count(*) from realtime.messages where topic = (select topic from t_topic)
     and payload::text like '%\\x%'),
  0::bigint,
  'broadcasts carry no change data'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1', (select topic from t_topic));
select is((select count(*) from realtime.messages where topic = (select topic from t_topic)),
  2::bigint, 'a paid member receives the wiki topic');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2', (select topic from t_topic));
select is((select count(*) from realtime.messages where topic = (select topic from t_topic)),
  0::bigint, 'a non-member does not');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b3', (select topic from t_topic));
select is((select count(*) from realtime.messages where topic = (select topic from t_topic)),
  2::bigint, 'a member without a subscription does, while the owner pays');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1', 'wiki:not-a-uuid');
select lives_ok($$ select count(*) from realtime.messages $$, 'a malformed topic is refused, not an error');

select * from finish();
rollback;
