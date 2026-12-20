/**
 * tiddly.app is the Docusaurus site, which hosts the web app.
 * The paths in APP_ROUTES are Docusaurus pages that mount the app shell
 * (web/plugins/app-shell.ts).
 * /dashboard/, /account/ and /pricing/ are Docusaurus pages.
 */
/** A trailing `/*` also serves every path below the prefix (web/plugins/app-shell.ts). */
export const APP_ROUTES = [
  "/try",
  "/sign-out",
  "/auth/callback",
  "/settings/*",
  "/invite/*",
] as const;
