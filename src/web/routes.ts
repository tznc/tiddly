/**
 * tiddly.app serves the Docusaurus site at the root and the web app beside it.
 * The app's static files live under APP_BASE (Vite `base` in `--mode web`);
 * the paths in APP_ROUTES serve the app shell, without a trailing slash.
 * The account dashboard (/dashboard/) and /pricing/ are Docusaurus pages.
 */
export const APP_BASE = "/_app/";
export const APP_SHELL = `${APP_BASE}index.html`;

/** A trailing `/*` matches the prefix itself and any path below it. */
export const APP_ROUTES = [
  "/try",
  "/sign-out",
  "/auth/callback",
  "/settings/*",
  "/invite/*",
] as const;

const matches = (route: string, pathname: string): boolean => {
  if (!route.endsWith("/*")) return pathname === route;
  const prefix = route.slice(0, -2);
  if (pathname === prefix) return true;
  return pathname.startsWith(`${prefix}/`) && !pathname.endsWith("/");
};

/** True when `pathname` is an app route. Trailing slashes never match. */
export const isAppRoute = (pathname: string): boolean =>
  APP_ROUTES.some((route) => matches(route, pathname));
