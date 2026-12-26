// The web app shell (../src/App.tsx), hosted by Docusaurus. Runs in Node.js
// (plugins/app-shell.ts) as well as the browser: no browser APIs here.

/** The shell's own route; its static files (wiki/index.html, core/) live below it. */
export const APP_SHELL_BASE = "/web/";

/** The shell's Tailwind stylesheet, below APP_SHELL_BASE. Only app routes link it. */
export const APP_SHELL_CSS = "app.css";

export type AppShellRoute = { path: string; exact: boolean };

/**
 * One Docusaurus route per app route (src/web/routes.ts), plus APP_SHELL_BASE.
 * A trailing `/*` matches any path below the prefix. The site uses trailing
 * slashes, so each path gets one.
 */
export const appShellRoutes = (appRoutes: readonly string[]): AppShellRoute[] =>
  [APP_SHELL_BASE, ...appRoutes].map((route) => {
    const exact = !route.endsWith("/*");
    const path = exact ? route : route.slice(0, -2);
    return { path: path.endsWith("/") ? path : `${path}/`, exact };
  });

/**
 * The Supabase project behind sign-in, sync and billing on the site. Both values
 * are public: they ship in the browser bundle. A build can point elsewhere, such
 * as the local QA stack, with SUPABASE_URL and SUPABASE_ANON_KEY.
 */
const PRODUCTION_SUPABASE = {
  url: "https://pqoldiiespnalbzbjlzy.supabase.co",
  anonKey: "sb_publishable_dXGkX8LVNRvBmRwrTSUH6g_sijoL8RM",
};

export const supabaseConfig = (env: Record<string, string | undefined>) => ({
  url: env.SUPABASE_URL || PRODUCTION_SUPABASE.url,
  anonKey: env.SUPABASE_ANON_KEY || PRODUCTION_SUPABASE.anonKey,
});

/** What Vite would put in `import.meta.env` for the shell's web build. */
export const importMetaEnv = (env: Record<string, string | undefined>) => ({
  BASE_URL: APP_SHELL_BASE,
  MODE: "web",
  DEV: false,
  PROD: true,
  SSR: false,
  VITE_SUPABASE_URL: supabaseConfig(env).url,
  VITE_SUPABASE_ANON_KEY: supabaseConfig(env).anonKey,
});

/** The code that replaces `import.meta.env`. Without the parentheses, `() => {…}.MODE` is a syntax error. */
export const importMetaEnvCode = (env: Record<string, string | undefined>) => `(${JSON.stringify(importMetaEnv(env))})`;

/**
 * Cloudflare Pages `_redirects`: a wildcard app route (`/invite/*`) serves its
 * page for every path below it, with status 200. No middleware runs on the site.
 */
export const pagesRedirects = (appRoutes: readonly string[]): string =>
  appRoutes
    .filter((route) => route.endsWith("/*"))
    .map((route) => `${route} ${route.slice(0, -1)} 200\n`)
    .join("");

/** Docs pages that moved: the old address and the new one. */
export const MOVED_DOCS: Record<string, string> = {
  "/docs/reference/plugins/tiddly-home/": "/docs/reference/plugins/tiddly-dashboard/",
};

export const docsRedirects = (moved: Record<string, string>): string =>
  Object.entries(moved)
    .map(([from, to]) => `${from.slice(0, -1)} ${to} 301\n${from} ${to} 301\n`)
    .join("");

/**
 * CSP for the app pages. Inline scripts run only by hash: each Docusaurus page
 * has one, which sets the colour mode. The wiki iframe (/web/wiki/index.html)
 * does not get it: TiddlyWiki boots from inline scripts and evaluates its modules.
 */
export const contentSecurityPolicy = (scriptHashes: readonly string[]): string =>
  [
    "default-src 'self'",
    ["script-src 'self' 'wasm-unsafe-eval'", ...scriptHashes].join(" "),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
    "frame-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

/** CSP sources ('sha256-…') for each inline <script> in `html`. */
export const inlineScriptHashes = async (html: string): Promise<string[]> => {
  const bodies = [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs = ""]) => !/\ssrc\s*=/i.test(` ${attrs}`))
    .map(([, , body = ""]) => body);
  return Promise.all(
    bodies.map(async (body) => {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
      return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
    }),
  );
};

/**
 * Cloudflare Pages `_headers`: the CSP and noindex on each app page. Paths are
 * exact, so the files below /web/ (the wiki iframe) keep the site defaults.
 */
// Build assets carry a content hash in their names, so they never change in place.
const IMMUTABLE_ASSETS = "/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n";

export const pagesHeaders = (appRoutes: readonly string[], scriptHashes: readonly string[]): string =>
  IMMUTABLE_ASSETS +
  [APP_SHELL_BASE, ...appRoutes.map((route) => (route.endsWith("/*") ? route : `${route}/`))]
    .map(
      (path) => `${path}\n  Content-Security-Policy: ${contentSecurityPolicy(scriptHashes)}\n  X-Robots-Tag: noindex\n`,
    )
    .join("");
