begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'paid@routes.test'),
  ('00000000-0000-0000-0000-0000000000c2', 'lapsed@routes.test');
insert into public.entitlements (user_id, status, current_period_end) values
  ('00000000-0000-0000-0000-0000000000c1', 'active', now() + interval '30 days'),
  ('00000000-0000-0000-0000-0000000000c2', 'canceled', now() + interval '30 days');
insert into public.usernames (user_id, username, changed_at) values
  ('00000000-0000-0000-0000-0000000000c1', 'payer', now() - interval '60 days'),
  ('00000000-0000-0000-0000-0000000000c2', 'lapser', now() - interval '60 days');
insert into public.published_wikis (owner_id, slug, mode, current_version) values
  ('00000000-0000-0000-0000-0000000000c1', 'notes', 'static', 'v1'),
  ('00000000-0000-0000-0000-0000000000c1', 'draft', 'static', null),
  ('00000000-0000-0000-0000-0000000000c2', 'old', 'interactive', 'v9');

set local role authenticated;
select throws_ok($$ select * from public.published_routes() $$, '42501', null, 'clients cannot list routes');
reset role;
set local role service_role;

select is(
  (select array_agg(username || '/' || slug || ':' || entitled order by slug) from public.published_routes()),
  array['payer/notes:true', 'lapser/old:false'],
  'lists live wikis with whether their owner is entitled'
);
select is(
  (select count(*) from public.published_routes('00000000-0000-0000-0000-0000000000c1')),
  1::bigint, 'filters by owner'
);

-- Renames on behalf of a user, as the publish function does.
select is(public.claim_username_as('00000000-0000-0000-0000-0000000000c1', 'payer2'), 'payer2', 'renames for the user');
select is(
  (select username from public.published_routes('00000000-0000-0000-0000-0000000000c1')),
  'payer2', 'routes follow the new name'
);
select is(
  (select redirect_to from public.active_username_redirects() where old_username = 'payer'),
  'payer2', 'the old name redirects to the new one'
);
select throws_ok(
  $$ select public.claim_username_as('00000000-0000-0000-0000-0000000000c1', 'payer3') $$,
  'PT429', null, 'the rename limit still applies'
);
select is(
  nullif(current_setting('request.jwt.claims', true), ''),
  null, 'the impersonated user does not leak past the call'
);

select * from finish();
rollback;
