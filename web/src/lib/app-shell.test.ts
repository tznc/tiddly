import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import {
  APP_SHELL_BASE,
  appShellRoutes,
  contentSecurityPolicy,
  importMetaEnv,
  importMetaEnvCode,
  supabaseConfig,
  inlineScriptHashes,
  pagesHeaders,
  docsRedirects,
  MOVED_DOCS,
  pagesRedirects,
} from "./app-shell.ts";

test("the app shell lives at /web/", () => {
  assert.equal(APP_SHELL_BASE, "/web/");
});

test("appShellRoutes adds one Docusaurus route per app route, plus /web/", () => {
  assert.deepEqual(appShellRoutes(["/sign-out", "/auth/callback", "/settings/*"]), [
    { path: "/web/", exact: true },
    { path: "/sign-out/", exact: true },
    { path: "/auth/callback/", exact: true },
    { path: "/settings/", exact: false },
  ]);
});

test("importMetaEnv gives the app its Vite env from the site's Supabase settings", () => {
  const env = importMetaEnv({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "anon" });
  assert.equal(env.BASE_URL, "/web/");
  assert.equal(env.PROD, true);
  assert.equal(env.DEV, false);
  assert.equal(env.VITE_SUPABASE_URL, "https://x.supabase.co");
  assert.equal(env.VITE_SUPABASE_ANON_KEY, "anon");
});

test("importMetaEnvCode is valid code right after an arrow", () => {
  assert.equal(new Function(`return () => ${importMetaEnvCode({})}.MODE;`)()(), "web");
});

test("supabaseConfig falls back to the production project when the build sets none", () => {
  const prod = {
    url: "https://pqoldiiespnalbzbjlzy.supabase.co",
    anonKey: "sb_publishable_dXGkX8LVNRvBmRwrTSUH6g_sijoL8RM",
  };
  assert.deepEqual(supabaseConfig({}), prod);
  assert.deepEqual(supabaseConfig({ SUPABASE_URL: "", SUPABASE_ANON_KEY: "" }), prod);
  assert.equal(importMetaEnv({}).VITE_SUPABASE_URL, prod.url);
});

test("supabaseConfig keeps a build's own project, such as the local QA stack", () => {
  const local = { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_ANON_KEY: "local" };
  assert.deepEqual(supabaseConfig(local), { url: "http://127.0.0.1:54321", anonKey: "local" });
});

test("pagesRedirects serves each wildcard app route's page for paths below it", () => {
  assert.equal(
    pagesRedirects(["/sign-out", "/settings/*", "/invite/*"]),
    "/settings/* /settings/ 200\n/invite/* /invite/ 200\n",
  );
});

test("docsRedirects sends the old address of a renamed page to the new one, with and without the slash", () => {
  assert.equal(docsRedirects({ "/docs/old/": "/docs/new/" }), "/docs/old /docs/new/ 301\n/docs/old/ /docs/new/ 301\n");
  assert.equal(MOVED_DOCS["/docs/reference/plugins/tiddly-home/"], "/docs/reference/plugins/tiddly-dashboard/");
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

test("pagesHeaders caches content-hashed build assets for a year", () => {
  assert.match(pagesHeaders([], []), /^\/assets\/\*\n {2}Cache-Control: public, max-age=31536000, immutable\n/);
});

test("pagesHeaders gives every app page the CSP and noindex, but not the wiki iframe", () => {
  const headers = pagesHeaders(["/sign-out", "/invite/*"], ["'sha256-abc='"]).replace(/^\/assets\/\*\n.*\n/, "");
  assert.equal(
    headers,
    ["/web/", "/sign-out/", "/invite/*"]
      .map(
        (path) =>
          `${path}\n  Content-Security-Policy: ${contentSecurityPolicy(["'sha256-abc='"])}\n  X-Robots-Tag: noindex\n`,
      )
      .join(""),
  );
  assert.doesNotMatch(headers, /\/web\/\*/);
});
