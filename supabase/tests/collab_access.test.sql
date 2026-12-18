begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

-- c1 owns the wiki and pays. c2 is a member with no subscription. c3 pays
-- but is not a member.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'owner@collab.test'),
  ('00000000-0000-0000-0000-0000000000c2', 'member@collab.test'),
  ('00000000-0000-0000-0000-0000000000c3', 'outsider@collab.test');
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000c1', 'active', now() + interval '30 days'),
  ('00000000-0000-0000-0000-0000000000c3', 'active', now() + interval '30 days');

create function pg_temp.act_as(p_user uuid, p_topic text default null) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  select set_config('realtime.topic', p_topic, true);
  set local role authenticated;
$$;

create function pg_temp.k(p_byte int) returns bytea language sql as $$
  select decode(repeat(lpad(to_hex(p_byte), 2, '0'), 32), 'hex')
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
create temp table t_wiki as select public.create_device_wiki(gen_random_uuid(), '{}', '{}') as id;
grant select on t_wiki to authenticated;
-- Accepted invites, so the owner can add members (collab_invites.test.sql).
reset role;
insert into public.wiki_invites (wiki_id, invited_by, email, role, accepted_by)
  select w.id, '00000000-0000-0000-0000-0000000000c1', usr.email, v.role, v.id
  from t_wiki w, (values
    ('00000000-0000-0000-0000-0000000000c2'::uuid, 'editor')) v(id, role)
  join auth.users usr on usr.id = v.id;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select public.add_wiki_member((select id from t_wiki), '00000000-0000-0000-0000-0000000000c2', 'editor', 1, '{}', '{}');
select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(1)], array['\xaa'::bytea]);

reset role;
create temp table t_topic as select 'wiki:' || id::text as topic from t_wiki;
grant select on t_topic to authenticated;
insert into storage.objects (bucket_id, name)
  select 'wiki-assets', id::text || '/' || repeat('a', 64) from t_wiki;

create function pg_temp.member_sees() returns bigint[] language sql as $$
  select array[
    (select count(*) from public.wikis),
    (select count(*) from public.wiki_members),
    (select count(*) from public.changes),
    (select count(*) from storage.objects where bucket_id = 'wiki-assets'),
    (select count(*) from realtime.messages where topic = (select topic from t_topic))
  ]
$$;

-- While the owner pays, a member needs no subscription of their own.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2', (select topic from t_topic));
select is(pg_temp.member_sees(), array[1, 2, 1, 1, 1]::bigint[],
  'a free member reads the wiki, members, changes, assets and broadcasts');
select lives_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(2)], array['\xbb'::bytea]) $$,
  'a free editor pushes to a paid owner''s wiki'
);
select lives_ok(
  $$ insert into storage.objects (bucket_id, name, owner) values ('wiki-assets', (select id from t_wiki)::text || '/' || repeat('b', 64), auth.uid()) $$,
  'a free editor uploads an asset'
);
select throws_ok($$ select public.create_device_wiki(gen_random_uuid(), '{}', '{}') $$, 'PT402', null,
  'a free member still cannot create a synced wiki of their own');

-- Key material follows the same rule: a free member reads their device
-- wraps and the key history, and may add wraps and rotate.
reset role;
insert into public.devices (id, user_id, kind, x25519, kem, signing, cert_sig)
  values ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000c2', 'device',
          pg_temp.k(5), decode(repeat('05', 1184), 'hex'), pg_temp.k(5), decode(repeat('05', 64), 'hex'));
insert into public.wiki_device_keys (wiki_id, device_id, key_version, wrapped_key)
  select id, '00000000-0000-0000-0000-0000000000d2', 1, '\x55' from t_wiki;
insert into public.wiki_key_history (wiki_id, key_version, rotated_at_sync_id, prev_key_sealed)
  select id, 9, 0, '\x66' from t_wiki;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2');
select is(array[(select count(*) from public.wiki_device_keys), (select count(*) from public.wiki_key_history)],
  array[1, 1]::bigint[], 'a free member reads their wraps and the key history');
select throws_ok(
  $$ select public.add_device_wraps((select id from t_wiki), 1, array['00000000-0000-0000-0000-0000000000d2']::uuid[], array['\x56']::bytea[]) $$,
  '23505', null, 'a free member passes the subscription check when adding wraps (the wrap exists)');
select throws_ok(
  $$ select public.rotate_wiki_key((select id from t_wiki), 2, 0, array[]::uuid[], array[]::bytea[], '\x00') $$,
  '40001', null, 'a free member passes the subscription check when rotating');

-- A paying non-member sees nothing.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c3', (select topic from t_topic));
select is(pg_temp.member_sees(), array[0, 0, 0, 0, 0]::bigint[],
  'a paying non-member reads nothing');

-- The owner's subscription lapses: every member loses access at once; the
-- owner keeps free sync (free_sync_rounds.test.sql).
reset role;
update public.entitlements set status = 'canceled'
  where user_id = '00000000-0000-0000-0000-0000000000c1';

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2', (select topic from t_topic));
select is(pg_temp.member_sees(), array[0, 0, 0, 0, 0]::bigint[],
  'after the owner lapses, a member reads nothing');
select throws_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(3)], array['\xcc'::bytea]) $$,
  'PT402', null,
  'after the owner lapses, a member cannot push'
);
select throws_ok(
  $$ insert into storage.objects (bucket_id, name, owner) values ('wiki-assets', (select id from t_wiki)::text || '/' || repeat('c', 64), auth.uid()) $$,
  '42501', null,
  'after the owner lapses, a member cannot upload'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1', (select topic from t_topic));
select is(pg_temp.member_sees(), array[1, 2, 0, 0, 0]::bigint[],
  'a lapsed owner falls back to free sync: metadata only outside a round');
select throws_ok(
  $$ select * from public.push_changes((select id from t_wiki), gen_random_uuid(), 1, array[pg_temp.k(4)], array['\xdd'::bytea]) $$,
  'PT429', null,
  'a lapsed owner cannot push outside a round'
);

-- A member who pays does not keep access to a lapsed owner's wiki.
reset role;
insert into public.entitlements (user_id, status, current_period_end)
  values ('00000000-0000-0000-0000-0000000000c2', 'active', now() + interval '30 days');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2', (select topic from t_topic));
select is(pg_temp.member_sees(), array[0, 0, 0, 0, 0]::bigint[],
  'a paying member of a lapsed owner''s wiki reads nothing');

-- Nothing is deleted: access returns when the owner pays again.
reset role;
select is((select count(*) from public.wiki_members where wiki_id = (select id from t_wiki)),
  2::bigint, 'membership survives the lapse');
select is((select count(*) from public.changes where wiki_id = (select id from t_wiki)),
  2::bigint, 'changes survive the lapse');
update public.entitlements set status = 'active'
  where user_id = '00000000-0000-0000-0000-0000000000c1';
delete from public.entitlements where user_id = '00000000-0000-0000-0000-0000000000c2';

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2', (select topic from t_topic));
select is(pg_temp.member_sees(), array[1, 2, 2, 2, 2]::bigint[],
  'when the owner pays again, the member reads everything again');

-- An owner whose period ended without a cancellation event counts as lapsed.
reset role;
update public.entitlements set current_period_end = now() - interval '1 day'
  where user_id = '00000000-0000-0000-0000-0000000000c1';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2');
select is((select count(*) from public.changes), 0::bigint,
  'an owner past their period end grants no access');

-- Helper functions do not leak other wikis' state.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c3');
select is(public.wiki_access((select id from t_wiki)), null,
  'wiki_access is null for a non-member');
reset role;
update public.entitlements set current_period_end = now() + interval '30 days'
  where user_id = '00000000-0000-0000-0000-0000000000c1';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2');
select is(public.wiki_access((select id from t_wiki)), 'editor',
  'wiki_access is the member''s role while the owner pays');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c3');
select ok(not public.wiki_owner_entitled((select id from t_wiki)),
  'wiki_owner_entitled reveals nothing to a non-member');

select * from finish();
rollback;
