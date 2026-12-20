-- Private app settings (tiddly_internal.admin_config) and the test-account
-- checkout coupon kept there under 'test_coupon'.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

select is((select value from tiddly_internal.admin_config where key = 'test_coupon'),
  '{"emails": [], "coupon_id": ""}'::jsonb,
  'seeded empty, so the coupon is off');
select lives_ok(
  $$ update tiddly_internal.admin_config
        set value = '{"emails": ["dev@example.com", "qa@example.com"], "coupon_id": "coupon_free"}'
      where key = 'test_coupon' $$,
  'a list of emails is accepted');
select throws_ok(
  $$ update tiddly_internal.admin_config set value = '{"emails": "dev@example.com", "coupon_id": "c"}' where key = 'test_coupon' $$,
  'P0001', 'admin_config: test_coupon does not match its schema',
  'a single email string is rejected');
select throws_ok(
  $$ update tiddly_internal.admin_config set value = '{"emails": [1], "coupon_id": "c"}' where key = 'test_coupon' $$,
  'P0001', 'admin_config: test_coupon does not match its schema',
  'a non-string email is rejected');
select throws_ok(
  $$ update tiddly_internal.admin_config set value = '{"emails": []}' where key = 'test_coupon' $$,
  'P0001', 'admin_config: test_coupon does not match its schema',
  'a missing coupon_id is rejected');

-- Only the service role reads or writes settings.
set local role service_role;
select is(public.admin_config_get('test_coupon') ->> 'coupon_id', 'coupon_free', 'the service role reads a key');
select lives_ok($$ select public.admin_config_set('other', '1') $$, 'the service role writes a key');
reset role;
set local role authenticated;
select throws_ok($$ select public.admin_config_get('test_coupon') $$, '42501', null, 'clients cannot read settings');
select throws_ok($$ select * from tiddly_internal.admin_config $$, '42501', null, 'clients cannot read the table');

select * from finish();
rollback;
