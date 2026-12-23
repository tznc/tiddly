begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'alice@test.local'),
  ('00000000-0000-0000-0000-0000000000c2', 'bob@test.local');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
$$;

create function pg_temp.pack(p_text text) returns text language sql as $$
  select json_build_array(json_build_object(
    'title', '$:/plugins/user/habits', 'type', 'application/json', 'plugin-type', 'plugin', 'text', p_text
  ))::text;
$$;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');

select is(
  (select version from public.registry_publish('habits', 'Habits', 'Habit tracker', '0.0.1',
    pg_temp.pack('{"tiddlers":{"a":{"module-type":"widget","text":"x"}}}'))),
  '0.0.1', 'a signed-in user publishes a new plugin');
select is((select owner_id from public.registry_plugins where slug = 'habits'),
  '00000000-0000-0000-0000-0000000000c1'::uuid, 'the first publisher owns the slug');
select ok((select has_javascript from public.registry_plugin_versions where slug = 'habits'),
  'the server notes that the pack has JavaScript');
select is((select sha256 from public.registry_plugin_versions where slug = 'habits'),
  encode(extensions.digest(pg_temp.pack('{"tiddlers":{"a":{"module-type":"widget","text":"x"}}}'), 'sha256'), 'hex'),
  'the server hashes the pack');

select throws_ok(
  $$ select public.registry_publish('habits', 'Habits', '', '0.0.1', pg_temp.pack('{}')) $$,
  'PT409', 'version already published', 'a version cannot be published twice');
select lives_ok(
  $$ select public.registry_publish('habits', 'Habits 2', 'Better', '0.0.2', pg_temp.pack('{"tiddlers":{}}')) $$,
  'the owner publishes a new version');
select is((select (latest_version, name, has_javascript)::text from public.registry_plugins where slug = 'habits'),
  '(0.0.2,"Habits 2",f)', 'the listing follows the latest version');

select throws_ok(
  $$ insert into public.registry_plugins (slug, owner_id, name, latest_version, has_javascript)
     values ('x', auth.uid(), 'x', '0.0.1', false) $$,
  '42501', null, 'users cannot write the tables directly');
select throws_ok(
  $$ select public.registry_publish('Bad Slug', 'x', '', '0.0.1', pg_temp.pack('{}')) $$,
  'PT400', 'slug must be lower-case letters, digits and dashes', 'slugs are validated');
select throws_ok(
  $$ select public.registry_publish('big', 'Big', '', '0.0.1', repeat('x', 1048577)) $$,
  'PT413', 'plugin is larger than 1 MB', 'packs over 1 MB are refused');

reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2');
select throws_ok(
  $$ select public.registry_publish('habits', 'Mine', '', '9.9.9', pg_temp.pack('{}')) $$,
  'PT403', 'this slug belongs to another publisher', 'others cannot publish under an owned slug');
select throws_ok(
  $$ select public.registry_unpublish('habits') $$,
  'PT403', 'this slug belongs to another publisher', 'others cannot unpublish');

reset role;
set local role anon;
select is((select count(*) from public.registry_plugin_versions where slug = 'habits'), 2::bigint,
  'anyone can browse the registry');
select throws_ok(
  $$ select public.registry_publish('anon', 'x', '', '0.0.1', pg_temp.pack('{}')) $$,
  '42501', null, 'anonymous visitors cannot publish');

select * from finish();
rollback;
