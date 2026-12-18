-- tiddly.app serves wikis at /<username>/<slug>, so usernames share a
-- namespace with the web app's routes. Reserve those route names.
--
-- Replacing the function does not recheck existing rows, so refuse the
-- migration if a claimed username would become reserved.

create or replace function public.is_valid_username(p_username text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_username ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    and length(p_username) between 3 and 30
    and p_username not in (
      -- Original reserved names.
      'about', 'admin', 'api', 'app', 'assets', 'auth', 'billing', 'blog',
      'cdn', 'docs', 'help', 'login', 'logout', 'mail', 'pub', 'public',
      'robots', 'root', 'settings', 'signup', 'sitemap', 'static', 'status',
      'support', 'system', 'tiddly', 'tiddlywiki', 'www',
      -- Web app routes.
      'account', 'accounts', 'callback', 'changelog', 'checkout', 'community',
      'contact', 'dashboard', 'download', 'downloads', 'edit', 'embed',
      'explore', 'export', 'feed', 'home', 'import', 'inbox', 'index',
      'invite', 'invites', 'legal', 'new', 'notifications', 'oauth',
      'password', 'plans', 'preview', 'pricing', 'privacy', 'profile',
      'publish', 'raw', 'register', 'reset', 'rss', 'search', 'security',
      'share', 'shared', 'sign-in', 'sign-out', 'sign-up', 'signin',
      'signout', 'subscribe', 'team', 'teams', 'terms', 'trash', 'upgrade',
      'user', 'users', 'verify', 'webhooks', 'wiki', 'wikis',
      'fonts', 'img', 'join', 'local', 'offline', 'releases', 'try', 'video',
      -- Platform and infrastructure paths.
      'favicon', 'functions', 'graphql', 'health', 'manifest', 'metrics',
      'null', 'org', 'orgs', 'realtime', 'rest', 'storage', 'undefined'
    )
$$;

do $$
declare
  v_taken text;
begin
  select string_agg(username, ', ') into v_taken
    from public.usernames where not public.is_valid_username(username);
  if v_taken is not null then
    raise exception 'claimed usernames are now reserved: %', v_taken;
  end if;
end;
$$;
