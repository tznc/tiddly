/**
 * Mirrors public.is_valid_username(): the regex and length from
 * supabase/migrations/20261220000000_publish_schema.sql, and the reserved
 * names from PR #303 (20261221000000_reserve_app_route_names.sql). The
 * database is the source of truth; keep this list in step with it.
 */
export const USERNAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// biome-ignore format: keep the SQL layout
export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  // Original reserved names.
  "about", "admin", "api", "app", "assets", "auth", "billing", "blog",
  "cdn", "docs", "help", "login", "logout", "mail", "pub", "public",
  "robots", "root", "settings", "signup", "sitemap", "static", "status",
  "support", "system", "tiddly", "tiddlywiki", "www",
  // Web app routes.
  "account", "accounts", "callback", "changelog", "checkout", "community",
  "contact", "dashboard", "download", "downloads", "edit", "embed",
  "explore", "export", "feed", "home", "import", "inbox", "index",
  "invite", "invites", "legal", "new", "notifications", "oauth",
  "password", "plans", "preview", "pricing", "privacy", "profile",
  "publish", "raw", "register", "reset", "rss", "search", "security",
  "share", "shared", "sign-in", "sign-out", "sign-up", "signin",
  "signout", "subscribe", "team", "teams", "terms", "trash", "upgrade",
  "user", "users", "verify", "webhooks", "wiki", "wikis",
  "fonts", "img", "join", "local", "offline", "releases", "try",
  // Platform and infrastructure paths.
  "favicon", "functions", "graphql", "health", "manifest", "metrics",
  "null", "org", "orgs", "realtime", "rest", "storage", "undefined",
  // The site's /video/ folder. Not reserved in the database yet.
  "video",
]);

export const isValidUsername = (name: string): boolean =>
  USERNAME_RE.test(name) &&
  name.length >= 3 &&
  name.length <= 30 &&
  !RESERVED_USERNAMES.has(name);

export const isValidSlug = (slug: string): boolean =>
  SLUG_RE.test(slug) && slug.length >= 1 && slug.length <= 64;
