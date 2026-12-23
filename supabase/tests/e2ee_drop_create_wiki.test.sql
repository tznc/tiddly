begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
select hasnt_function('public', 'create_wiki', 'the per-user create_wiki is gone');
select * from finish();
rollback;
