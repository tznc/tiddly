\pset pager off
create or replace function public.t_as(n int) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', lpad(n::text,8,'0')||'-0000-0000-0000-000000000000')::text, false) $$;
create or replace function public.t_uid(n int) returns uuid language sql immutable as $$ select (lpad(n::text,8,'0')||'-0000-0000-0000-000000000000')::uuid $$;
create or replace function public.t_dev(n int) returns uuid language sql immutable as $$ select ('d0000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create or replace function public.t_b(n int) returns bytea language sql immutable as $$ select decode(repeat('ab',n),'hex') $$;
-- 1 owner(paid) 2 editor 3 viewer 4 stranger(free) 5 freeuser 6 former
insert into auth.users select t_uid(i), 'u'||i||'@x.test', now(), '{}' from generate_series(1,6) i;
insert into public.entitlements(user_id,status,current_period_end) values (t_uid(1),'active',now()+interval '30 days');
set role authenticated;
do $$ begin for i in 1..6 loop perform t_as(i); perform publish_identity(t_b(32), t_dev(i), t_b(32), t_b(1184), t_b(32), t_b(64), t_b(10), '{}'); end loop; end $$;
reset role;
-- wiki A of owner with editor, viewer
set role authenticated; select t_as(1);
select create_device_wiki('aaaaaaaa-0000-0000-0000-000000000000', array[t_dev(1)], array[t_b(10)]);
do $$ declare i int; inv uuid; begin
 for i in 2..3 loop
  perform t_as(1); inv := invite_wiki_member('aaaaaaaa-0000-0000-0000-000000000000','u'||i||'@x.test', case i when 2 then 'editor' else 'viewer' end);
  perform t_as(i); perform accept_wiki_invite(inv);
  perform t_as(1); perform add_wiki_member('aaaaaaaa-0000-0000-0000-000000000000', t_uid(i), case i when 2 then 'editor' else 'viewer' end, 1, array[t_dev(i)], array[t_b(10)]);
 end loop; end $$;

\echo === P1 viewer (read only) rotates the wiki key with junk wraps
select t_as(3);
select wiki_role('aaaaaaaa-0000-0000-0000-000000000000');
select rotate_wiki_key('aaaaaaaa-0000-0000-0000-000000000000', 2, 0, array[t_dev(1),t_dev(2),t_dev(3)], array['\x00'::bytea,'\x00','\x00'], '\x00');
select t_as(1);
select key_version, (select encode(wrapped_key,'hex') from wiki_device_keys where key_version=2) owner_wrap_v2 from wikis where id='aaaaaaaa-0000-0000-0000-000000000000';

\echo === P2 viewer pre-empts the wrap of the owner''s newly linked device
select register_device(t_dev(101),'device',t_b(32),t_b(1184),t_b(32),t_b(64));
select t_as(3);
select add_device_wraps('aaaaaaaa-0000-0000-0000-000000000000', 2, array[t_dev(101)], array['\x00'::bytea]);
select t_as(1);
select add_device_wraps('aaaaaaaa-0000-0000-0000-000000000000', 2, array[t_dev(101)], array[t_b(10)]);

\echo === P3 free stranger grows the global key log, which every client downloads whole
select t_as(4);
reset role; select count(*) before, max(seq) from key_log; set role authenticated; select t_as(4);
\timing on
do $$ begin for i in 1000..3999 loop begin perform register_device(t_dev(i),'device',t_b(32),t_b(1184),t_b(32),t_b(64)); perform revoke_device(t_dev(i)); end; end loop; end $$;
\timing off
reset role;
\echo (one leaf is appended per commit; repeat as separate commits)
set role authenticated; select t_as(4);
select format('select register_device(t_dev(%s),''device'',t_b(32),t_b(1184),t_b(32),t_b(64))', i) from generate_series(5000,5499) i \gexec
reset role; select count(*) after, count(*) filter (where user_id=t_uid(4)) by_stranger from key_log;
select count(*) device_rows, pg_size_pretty(pg_total_relation_size('devices')) from devices where user_id=t_uid(4);

\echo === P4 stranger / former member reads who is in a wiki they do not belong to
set role authenticated; select t_as(4);
select distinct d.user_id from unnest(wiki_live_device_ids('aaaaaaaa-0000-0000-0000-000000000000')) x join devices d on d.id=x order by 1;

\echo === P5 stranger probes another user''s private slug
select t_as(1); select rename_wiki('aaaaaaaa-0000-0000-0000-000000000000','acme-layoff-plan');
select t_as(4);
select wiki_slug_free(t_uid(1),'acme-layoff-plan',null) taken_if_false, wiki_slug_free(t_uid(1),'nothing-here',null);

\echo === P6 editor squats the owner''s slug namespace
select t_as(2);
do $$ begin for i in 1..2000 loop perform rename_wiki('aaaaaaaa-0000-0000-0000-000000000000','squat-'||i); end loop; end $$;
reset role; select count(*) redirects from wiki_slug_redirects; set role authenticated;
select t_as(1); select slug_available('squat-7') owner_can_use;

\echo === P7 free user: zero-byte payloads are not counted by the quota
select t_as(5);
select create_device_wiki('bbbbbbbb-0000-0000-0000-000000000000', array[t_dev(5)], array[t_b(10)]);
select sync_round_begin('bbbbbbbb-0000-0000-0000-000000000000') is not null;
\timing on
do $$ begin for i in 1..400 loop perform push_changes('bbbbbbbb-0000-0000-0000-000000000000', t_dev(5), 1, (select array_agg(t_b(32)) from generate_series(1,500)), (select array_agg(''::bytea) from generate_series(1,500))); end loop; end $$;
\timing off
select used_bytes, quota_bytes from sync_plan_usage();
reset role; select count(*), pg_size_pretty(pg_total_relation_size('changes')) from changes; set role authenticated;

\echo === P8 free user: assets survive delete_wiki and stop counting
select t_as(5);
do $$ declare w uuid; i int; begin
 for i in 1..5 loop
  w := gen_random_uuid(); perform create_device_wiki(w, array[t_dev(5)], array[t_b(10)]);
  reset role; update sync_rounds set started_at='-infinity'; set role authenticated; -- stands for waiting one hour
  perform sync_round_begin(w);
  insert into storage.objects(bucket_id,name,metadata) values ('wiki-assets', w||'/'||repeat('a',64), '{"size":52428800}');
  perform delete_wiki(w);
 end loop; end $$;
select used_bytes, quota_bytes from sync_plan_usage();
reset role; select count(*) orphan_objects, pg_size_pretty(sum((metadata->>'size')::bigint)) from storage.objects o where not exists(select 1 from wikis where id=asset_wiki_id(o.name)); set role authenticated;

\echo === P9 free user: quota is checked before the upload, so it overshoots
select t_as(5);
reset role; update sync_rounds set started_at='-infinity'; set role authenticated;
select sync_round_begin('bbbbbbbb-0000-0000-0000-000000000000') is not null;
do $$ begin for i in 1..20 loop begin insert into storage.objects(bucket_id,name,metadata) values ('wiki-assets','bbbbbbbb-0000-0000-0000-000000000000/'||lpad(i::text,64,'0'),'{"size":0}'); end; end loop; end $$;
\echo (20 uploads admitted while still empty; storage then records their real size)
reset role; update storage.objects set metadata='{"size":52428800}' where name like 'bbbbbbbb%'; set role authenticated; select t_as(5);
select pg_size_pretty(used_bytes) used, pg_size_pretty(quota_bytes) quota from sync_plan_usage();

\echo === P10 parallel AI reservations pass the spend limit
reset role; set role service_role;
select t_as(1); reset role;
insert into ai_spend_limits values (t_uid(1), 0.01);
select count(*) reservations_admitted from (select (ai_reserve(t_uid(1),'claude-fable-5-2',1000000)).usage_id from generate_series(1,200)) x;
select ai_billed_in_window(t_uid(1)) billed_at_check_time;

\echo === P11 unlimited sizes on key backup / registry
set role authenticated; select t_as(4);
update user_key_backups set ciphertext = decode(repeat('00', 100*1024*1024),'hex') where user_id=t_uid(4);
select pg_size_pretty(octet_length(ciphertext)::bigint) from user_key_backups where user_id=t_uid(4);
do $$ begin for i in 1..50 loop perform registry_publish('filler','x','',i||'.0.0', repeat('a',1048576)); end loop; end $$;
reset role; select count(*), pg_size_pretty(sum(octet_length(pack))::bigint) from registry_plugin_versions;
set role authenticated; select t_as(4);
select has_javascript from registry_publish('sneaky','x','','1.0.0','[{"title":"$:/plugins/a","module\u002dtype":"startup","type":"application\/javascript","text":"1"}]');

\echo === P12 anon
reset role; set role anon; select set_config('request.jwt.claims','',false);
select count(*) from wikis; select count(*) from devices; select count(*) from key_log; select count(*) from changes;
