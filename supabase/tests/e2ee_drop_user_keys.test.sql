begin;
create extension if not exists pgtap with schema extensions;
select plan(2);
select hasnt_table('public', 'user_public_keys', 'per-user public keys are gone');
select hasnt_function('public', 'publish_user_keys', 'the per-user key setup function is gone');
select * from finish();
rollback;
