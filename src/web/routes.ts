/**
 * tiddly.app serves the Docusaurus site at the root and the web app beside it.
 * The paths in APP_ROUTES are Docusaurus pages that mount the app shell
 * (web/plugins/app-shell.ts). APP_BASE is the old Vite web build's base.
 * /dashboard/, /account/ and /pricing/ are Docusaurus pages.
 */
export const APP_BASE = "/_app/";
export const APP_SHELL = `${APP_BASE}index.html`;

/** A trailing `/*` also serves every path below the prefix (web/plugins/app-shell.ts). */
export const APP_ROUTES = [
  "/try",
  "/sign-out",
  "/auth/callback",
  "/settings/*",
  "/invite/*",
] as const;
