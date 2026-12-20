// The web app shell (../src/App.tsx), hosted by Docusaurus. Runs in Node.js
// (plugins/app-shell.ts) as well as the browser: no browser APIs here.

/** The shell's own route; its static files (wiki/index.html, core/) live below it. */
export const APP_SHELL_BASE = "/app/";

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

/** What Vite would put in `import.meta.env` for the shell's web build. */
export const importMetaEnv = (env: Record<string, string | undefined>) => ({
  BASE_URL: APP_SHELL_BASE,
  MODE: "web",
  DEV: false,
  PROD: true,
  SSR: false,
  VITE_SUPABASE_URL: env.SUPABASE_URL || undefined,
  VITE_SUPABASE_ANON_KEY: env.SUPABASE_ANON_KEY || undefined,
});
