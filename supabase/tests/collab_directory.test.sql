begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

-- g1 owns the wiki and pays; g2 signed in with Google (has a full name);
-- g3 has only an email; g4 is not a member.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'owner@dir.test', now(), '{"name": "Olive Owner"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'gina@dir.test', now(), '{"full_name": "Gina Google", "name": "gina"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'plain@dir.test', now(), '{}'),
  ('00000000-0000-0000-0000-0000000000a4', 'outsider@dir.test', now(), '{}');
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000a1', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
create temp table t_wiki as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
grant select on t_wiki to authenticated;
reset role;
insert into public.wiki_invites (wiki_id, invited_by, email, role, accepted_by)
  select w.id, '00000000-0000-0000-0000-0000000000a1', u.email, v.role, v.id
  from t_wiki w, (values ('00000000-0000-0000-0000-0000000000a2'::uuid, 'editor'),
                          ('00000000-0000-0000-0000-0000000000a3'::uuid, 'viewer')) v(id, role)
  join auth.users u on u.id = v.id;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000a2', 'editor', 1, '{}', '{}');
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000a3', 'viewer', 1, '{}', '{}');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a3');
select results_eq(
  $$ select user_id, role, display_name, email, is_me from public.wiki_member_directory((select id from t_wiki)) order by role, display_name $$,
  $$ values ('00000000-0000-0000-0000-0000000000a2'::uuid, 'editor'::text, 'Gina Google'::text, 'gina@dir.test'::text, false),
            ('00000000-0000-0000-0000-0000000000a1'::uuid, 'owner', 'Olive Owner', 'owner@dir.test', false),
            ('00000000-0000-0000-0000-0000000000a3'::uuid, 'viewer', 'plain@dir.test', 'plain@dir.test', true) $$,
  'members see each other by provider name, else email');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a4');
select is((select count(*) from public.wiki_member_directory((select id from t_wiki))), 0::bigint,
  'a non-member sees nobody');

reset role;
update public.entitlements set status = 'canceled' where user_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');
select is((select count(*) from public.wiki_member_directory((select id from t_wiki))), 0::bigint,
  'after the owner lapses, members see nobody');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a2');
select is(public.my_display_name(), 'Gina Google', 'an account reads its own display name');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a3');
select is(public.my_display_name(), 'plain@dir.test', 'without a provider name the email is used');

select * from finish();
rollback;
