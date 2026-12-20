import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import {
  APP_SHELL_BASE,
  appShellRoutes,
  contentSecurityPolicy,
  importMetaEnv,
  inlineScriptHashes,
  pagesHeaders,
  pagesRedirects,
} from "./app-shell.ts";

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

test("pagesRedirects serves each wildcard app route's page for paths below it", () => {
  assert.equal(
    pagesRedirects(["/try", "/settings/*", "/invite/*"]),
    "/settings/* /settings/ 200\n/invite/* /invite/ 200\n",
  );
});

test("contentSecurityPolicy keeps scripts to the site's own files and the given hashes", () => {
  const csp = contentSecurityPolicy(["'sha256-abc='"]);
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval' 'sha256-abc='; /);
  assert.match(csp, /frame-ancestors 'none'/);
  const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src")) ?? "";
  assert.doesNotMatch(scriptSrc, /'unsafe-inline'|'unsafe-eval'/);
});

test("inlineScriptHashes hashes each inline script and skips external ones", async () => {
  const body = "!function(){document.documentElement.dataset.theme='dark'}()";
  const html = `<script src=/assets/js/main.js defer></script><script>${body}</script>`;
  const digest = createHash("sha256").update(body).digest("base64");
  assert.deepEqual(await inlineScriptHashes(html), [`'sha256-${digest}'`]);
});

test("pagesHeaders gives every app page the CSP and noindex, but not the wiki iframe", () => {
  const headers = pagesHeaders(["/try", "/invite/*"], ["'sha256-abc='"]);
  assert.equal(
    headers,
    ["/app/", "/try/", "/invite/*"]
      .map(
        (path) =>
          `${path}\n  Content-Security-Policy: ${contentSecurityPolicy(["'sha256-abc='"])}\n  X-Robots-Tag: noindex\n`,
      )
      .join(""),
  );
  assert.doesNotMatch(headers, /\/app\/\*/);
});
