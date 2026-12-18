begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

-- App routes on tiddly.app share the username namespace.
select ok(not public.is_valid_username('sign-in'), 'sign-in is reserved');
select ok(not public.is_valid_username('dashboard'), 'dashboard is reserved');
select ok(not public.is_valid_username('download'), 'download is reserved');
select ok(not public.is_valid_username('wikis'), 'wikis is reserved');
select ok(not public.is_valid_username('oauth'), 'oauth is reserved');
-- Names reserved before stay reserved.
select ok(not public.is_valid_username('admin'), 'admin is still reserved');
-- Minimum length is 3.
select ok(not public.is_valid_username('ab'), 'two characters is too short');
select ok(public.is_valid_username('abc'), 'three characters is long enough');

select * from finish();
rollback;
