begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

-- g1 owns the wiki and pays; g2 is a member without a subscription; g3 pays
-- but is not a member.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000a7', 'owner@presence.test', now()),
  ('00000000-0000-0000-0000-0000000000a8', 'member@presence.test', now()),
  ('00000000-0000-0000-0000-0000000000a9', 'outsider@presence.test', now());
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000a7', 'active', now() + interval '30 days'),
  ('00000000-0000-0000-0000-0000000000a9', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid, p_topic text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  select set_config('realtime.topic', p_topic, true);
  set local role authenticated;
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a7', null);
create temp table t_wiki as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
grant select on t_wiki to authenticated;
reset role;
insert into public.wiki_invites (wiki_id, invited_by, email, role, accepted_by)
  select id, '00000000-0000-0000-0000-0000000000a7', 'member@presence.test', 'viewer',
    '00000000-0000-0000-0000-0000000000a8' from t_wiki;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a7', null);
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000a8', 'viewer', 1, '{}', '{}');

reset role;
create temp table t_topic as select 'wiki:' || id::text as topic from t_wiki;
grant select on t_topic to authenticated;
insert into realtime.messages (topic, extension, event, payload, private)
  select topic, 'presence', 'presence', '{"sealed":"x"}', true from t_topic;

create function pg_temp.track() returns void language sql as $$
  insert into realtime.messages (topic, extension, event, payload, private)
  select topic, 'presence', 'presence', '{"sealed":"y"}', true from t_topic
$$;
create function pg_temp.seen() returns bigint language sql as $$
  select count(*) from realtime.messages
  where topic = (select topic from t_topic) and extension = 'presence'
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a8', (select topic from t_topic));
select lives_ok($$ select pg_temp.track() $$, 'a viewer tracks presence on the wiki topic');
select is(pg_temp.seen(), 2::bigint, 'a viewer receives presence');
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, payload, private)
     select topic, 'broadcast', 'changes', '{"last_sync_id": 999}', true from t_topic $$,
  '42501', null, 'a member cannot forge a changes broadcast');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a9', (select topic from t_topic));
select throws_ok($$ select pg_temp.track() $$, '42501', null, 'a non-member cannot track presence');
select is(pg_temp.seen(), 0::bigint, 'a non-member receives no presence');

reset role;
update public.entitlements set status = 'canceled' where user_id = '00000000-0000-0000-0000-0000000000a7';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a8', (select topic from t_topic));
select throws_ok($$ select pg_temp.track() $$, '42501', null, 'after the owner lapses, a member cannot track presence');
select is(pg_temp.seen(), 0::bigint, 'after the owner lapses, a member receives no presence');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a8', 'wiki:not-a-uuid');
select lives_ok($$ select count(*) from realtime.messages $$, 'a malformed topic is refused, not an error');

select * from finish();
rollback;
