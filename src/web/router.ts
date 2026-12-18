import { isValidSlug, isValidUsername } from "./names";
import { APP_BASE, isAppRoute } from "./routes";

/**
 * How tiddly.app answers a path. The first matching rule wins:
 * 1. /_app/* is an app asset.
 * 2. An app route (routes.ts) serves the app shell.
 * 3. A path the site build has is a site asset.
 * 4. /:username/:slug serves the app shell.
 * 5. /:username alone is not found, for now.
 * 6. Anything else is not found (the site's 404 page).
 * An app path with a trailing slash redirects (308) to the path without it.
 */
export type Route =
  | { kind: "asset"; source: "app" | "site" }
  | { kind: "app" }
  | { kind: "redirect"; status: 308; location: string }
  | { kind: "notFound" };

const isWikiPath = (pathname: string): boolean => {
  const [username, slug, ...rest] = pathname.slice(1).split("/");
  return (
    rest.length === 0 &&
    slug !== undefined &&
    isValidUsername(username) &&
    isValidSlug(slug)
  );
};

const redirect = (location: string): Route => ({
  kind: "redirect",
  status: 308,
  location,
});

export const route = async (
  pathname: string,
  siteHasPath: (pathname: string) => boolean | Promise<boolean>,
): Promise<Route> => {
  if (pathname.startsWith(APP_BASE)) return { kind: "asset", source: "app" };
  if (isAppRoute(pathname)) return { kind: "app" };
  const bare =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : undefined;
  if (bare !== undefined && isAppRoute(bare)) return redirect(bare);
  if (await siteHasPath(pathname)) return { kind: "asset", source: "site" };
  if (isWikiPath(pathname)) return { kind: "app" };
  if (bare !== undefined && isWikiPath(bare)) return redirect(bare);
  return { kind: "notFound" };
};

/**
 * CSP for the app shell. No inline scripts. The wiki iframe
 * (/_app/wiki/index.html) is an app asset and does not get it: TiddlyWiki
 * boots from inline scripts and evaluates its modules.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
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

export const APP_SHELL_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "X-Robots-Tag": "noindex",
  "Cache-Control": "no-cache",
};

export const IMMUTABLE = "public, max-age=31536000, immutable";

/** Vite hashes the names under /_app/assets/; other /_app/ files keep their names. */
export const appAssetCacheControl = (pathname: string): string =>
  pathname.startsWith(`${APP_BASE}assets/`) ? IMMUTABLE : "no-cache";
