begin;
create extension if not exists pgtap with schema extensions;
select plan(26);

-- f1 is free with two wikis, f2 is free and not a member, p1 pays.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'free@rounds.test'),
  ('00000000-0000-0000-0000-0000000000f2', 'other@rounds.test'),
  ('00000000-0000-0000-0000-0000000000a1', 'paid@rounds.test');
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000a1', 'active', now() + interval '30 days');
insert into public.wikis (id, created_by) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000f1'),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000f1'),
  ('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000a1');
insert into public.wiki_members (wiki_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000f1', 'owner'),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000f1', 'owner'),
  ('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000a1', 'owner');
insert into public.changes (wiki_id, sync_id, tiddler_key, device_id, author_id, key_version, payload) values
  ('00000000-0000-0000-0000-0000000000b1', 1, decode(repeat('01', 32), 'hex'), gen_random_uuid(),
   '00000000-0000-0000-0000-0000000000f1', 1, '\xaa');
update public.wikis set last_sync_id = 1 where id = '00000000-0000-0000-0000-0000000000b1';
insert into storage.objects (bucket_id, name)
  values ('wiki-assets', '00000000-0000-0000-0000-0000000000b1/' || repeat('a', 64));

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;
create function pg_temp.k(p_byte int) returns bytea language sql as $$
  select decode(repeat(lpad(to_hex(p_byte), 2, '0'), 32), 'hex')
$$;
create function pg_temp.push(p_wiki uuid, p_byte int) returns void language sql as $$
  select from public.push_changes(p_wiki, gen_random_uuid(), 1, array[pg_temp.k(p_byte)], array['\xbb'::bytea])
$$;

-- Limits are readable, one config row.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select results_eq(
  $$ select round_interval, round_window, max_synced_wikis, quota_bytes from public.sync_free_plan $$,
  $$ values (interval '1 hour', interval '10 minutes', 2, 10485760::bigint) $$,
  'free plan limits are one config row'
);

-- A free owner sees their wikis but no changes until a round opens.
select is((select count(*) from public.wikis), 2::bigint, 'free owner reads their wikis');
select is((select count(*) from public.wiki_members), 2::bigint, 'free owner reads membership');
select is((select count(*) from public.changes), 0::bigint, 'no changes outside a round');
select is((select count(*) from storage.objects where bucket_id = 'wiki-assets'), 0::bigint, 'no assets outside a round');
select throws_ok(
  $$ select pg_temp.push('00000000-0000-0000-0000-0000000000b1', 2) $$,
  'PT429', null, 'push outside a round is refused'
);

-- Beginning a round opens a window on that wiki only.
select isnt((select public.sync_round_begin('00000000-0000-0000-0000-0000000000b1')), null, 'free owner begins a round');
select is((select count(*) from public.changes), 1::bigint, 'changes are readable during the round');
select is((select count(*) from storage.objects where bucket_id = 'wiki-assets'), 1::bigint, 'assets are readable during the round');
select lives_ok($$ select pg_temp.push('00000000-0000-0000-0000-0000000000b1', 2) $$, 'push during the round');
select throws_ok(
  $$ select public.sync_round_begin('00000000-0000-0000-0000-0000000000b1') $$,
  'PT429', null, 'the same wiki cannot sync again during its open window'
);
select throws_ok(
  $$ select public.sync_round_begin('00000000-0000-0000-0000-0000000000b2') $$,
  'PT429', null, 'a second wiki waits for the next hourly slot'
);
select throws_ok(
  $$ select pg_temp.push('00000000-0000-0000-0000-0000000000b2', 3) $$,
  'PT429', null, 'and cannot push meanwhile'
);
select ok(
  (select next_round_at between now() + interval '59 minutes' and now() + interval '61 minutes'
   from public.sync_round_status()),
  'status reports the next allowed round'
);
select is((select open_wiki_id from public.sync_round_status()), '00000000-0000-0000-0000-0000000000b1'::uuid,
  'status names the open wiki');

-- The window closes after 10 minutes; the next round waits for the hour.
reset role;
update public.sync_rounds set started_at = now() - interval '11 minutes';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select is((select count(*) from public.changes), 0::bigint, 'changes are hidden once the window closes');
select throws_ok(
  $$ select pg_temp.push('00000000-0000-0000-0000-0000000000b1', 4) $$,
  'PT429', null, 'push after the window is refused'
);
select throws_ok(
  $$ select public.sync_round_begin('00000000-0000-0000-0000-0000000000b1') $$,
  'PT429', null, 'the same wiki also waits for the hour'
);
reset role;
update public.sync_rounds set started_at = now() - interval '61 minutes';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select isnt((select public.sync_round_begin('00000000-0000-0000-0000-0000000000b2')), null, 'next hour, the other wiki gets the round');
select lives_ok($$ select pg_temp.push('00000000-0000-0000-0000-0000000000b2', 5) $$, 'and pushes');

-- Free users may still add wraps for a new device of their own wiki.
select lives_ok(
  $$ select public.add_device_wraps('00000000-0000-0000-0000-0000000000b2', 1, '{}', '{}') $$,
  'free owner may wrap keys for their devices'
);

-- Outsiders get nothing.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');
select throws_ok(
  $$ select public.sync_round_begin('00000000-0000-0000-0000-0000000000b1') $$,
  '42501', null, 'non-member cannot begin a round'
);
select is((select count(*) from public.wikis), 0::bigint, 'non-member reads no wikis');

-- Paid owners are unlimited and need no round.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select is((select public.sync_round_begin('00000000-0000-0000-0000-0000000000b3')), null::timestamptz,
  'paid round has no window');
select lives_ok($$ select pg_temp.push('00000000-0000-0000-0000-0000000000b3', 6) $$, 'paid push without a round');
select lives_ok($$ select pg_temp.push('00000000-0000-0000-0000-0000000000b3', 7) $$, 'and again, unlimited');

select * from finish();
rollback;
