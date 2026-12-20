import assert from "node:assert/strict";
import { test } from "node:test";
import { APP_SHELL_BASE, appShellRoutes, importMetaEnv } from "./app-shell.ts";

test("the app shell lives at /app/", () => {
  assert.equal(APP_SHELL_BASE, "/app/");
});

test("appShellRoutes adds one Docusaurus route per app route, plus /app/", () => {
  assert.deepEqual(appShellRoutes(["/try", "/auth/callback", "/settings/*"]), [
    { path: "/app/", exact: true },
    { path: "/try/", exact: true },
    { path: "/auth/callback/", exact: true },
    { path: "/settings/", exact: false },
  ]);
});

test("importMetaEnv gives the app its Vite env from the site's Supabase settings", () => {
  const env = importMetaEnv({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "anon" });
  assert.equal(env.BASE_URL, "/app/");
  assert.equal(env.PROD, true);
  assert.equal(env.DEV, false);
  assert.equal(env.VITE_SUPABASE_URL, "https://x.supabase.co");
  assert.equal(env.VITE_SUPABASE_ANON_KEY, "anon");
});

test("importMetaEnv leaves Supabase unset when the build has none", () => {
  const env = importMetaEnv({});
  assert.equal(env.VITE_SUPABASE_URL, undefined);
  assert.equal(env.VITE_SUPABASE_ANON_KEY, undefined);
});
