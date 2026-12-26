reset role; update sync_rounds set started_at=now();
set role authenticated; select t_as(5);
explain (analyze, costs off) select payload from changes where wiki_id='bbbbbbbb-0000-0000-0000-000000000000' and sync_id > 0 order by sync_id limit 200;
reset role;
explain (analyze, costs off) select payload from changes where wiki_id='bbbbbbbb-0000-0000-0000-000000000000' and sync_id > 0 order by sync_id limit 200;
explain (analyze, costs off) select sync_used_bytes(t_uid(5));
