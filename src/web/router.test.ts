import { describe, expect, it } from "vitest";
import {
  APP_SHELL_HEADERS,
  CONTENT_SECURITY_POLICY,
  IMMUTABLE,
  appAssetCacheControl,
  route,
} from "./router";

const site = new Set([
  "/",
  "/docs/",
  "/docs/intro/",
  "/download/",
  "/assets/css/x.css",
  "/404.html",
]);
const siteHasPath = (path: string) => site.has(path);
const at = (path: string) => route(path, siteHasPath);

describe("route", () => {
  it.each([
    "/_app/index.html",
    "/_app/assets/index-abc.js",
    "/_app/wiki/index.html",
    "/_app/missing",
  ])("%s is an app asset", async (path) => {
    expect(await at(path)).toEqual({ kind: "asset", source: "app" });
  });

  it.each([
    "/try",
    "/sign-in",
    "/sign-up",
    "/sign-out",
    "/auth/callback",
    "/dashboard",
    "/settings",
    "/settings/profile",
    "/invite/abc123",
  ])("%s serves the app shell", async (path) => {
    expect(await at(path)).toEqual({ kind: "app" });
  });

  it.each([
    ["/dashboard/", "/dashboard"],
    ["/try/", "/try"],
    ["/auth/callback/", "/auth/callback"],
    ["/settings/", "/settings"],
    ["/settings/profile/", "/settings/profile"],
    ["/invite/abc/", "/invite/abc"],
    ["/alice/notes/", "/alice/notes"],
  ])("%s redirects to %s", async (path, location) => {
    expect(await at(path)).toEqual({ kind: "redirect", status: 308, location });
  });

  it.each([
    "/",
    "/docs/",
    "/docs/intro/",
    "/download/",
    "/assets/css/x.css",
    "/404.html",
  ])("%s is a site asset", async (path) => {
    expect(await at(path)).toEqual({ kind: "asset", source: "site" });
  });

  it("lets the site win over a wiki path", async () => {
    expect(
      await route("/alice/notes", (path) => path === "/alice/notes"),
    ).toEqual({
      kind: "asset",
      source: "site",
    });
  });

  it("does not ask the site about app routes", async () => {
    expect(
      await route("/dashboard", () => Promise.reject(new Error("asked"))),
    ).toEqual({ kind: "app" });
  });

  it.each(["/alice/notes", "/bob-smith/my-wiki-2", "/abc/x"])(
    "%s serves the app shell",
    async (path) => {
      expect(await at(path)).toEqual({ kind: "app" });
    },
  );

  it.each([
    "/alice",
    "/alice/",
    "/ab/notes",
    "/Alice/notes",
    "/alice/Notes",
    "/alice/notes.html",
    "/alice/a--b",
    "/docs/missing",
    "/www/notes",
    "/dashboard/notes",
    "/sign-in/notes",
    "/alice/notes/more",
    "/alice/notes//",
    "/_app",
    "/nope",
    "/nope/",
    "/dashboard/x/",
  ])("%s is not found", async (path) => {
    expect(await at(path)).toEqual({ kind: "notFound" });
  });
});

describe("headers", () => {
  it("keeps the CSP strict", () => {
    expect(CONTENT_SECURITY_POLICY).toBe(
      [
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
      ].join("; "),
    );
    expect(CONTENT_SECURITY_POLICY).not.toContain("'unsafe-eval'");
  });

  it("marks app pages noindex and unframeable", () => {
    expect(APP_SHELL_HEADERS).toEqual({
      "Content-Security-Policy": CONTENT_SECURITY_POLICY,
      "X-Robots-Tag": "noindex",
      "Cache-Control": "no-cache",
    });
  });

  it("caches hashed app files forever and revalidates the rest", () => {
    expect(IMMUTABLE).toBe("public, max-age=31536000, immutable");
    expect(appAssetCacheControl("/_app/assets/index-abc.js")).toBe(IMMUTABLE);
    expect(appAssetCacheControl("/_app/wiki/index.html")).toBe("no-cache");
    expect(appAssetCacheControl("/_app/index.html")).toBe("no-cache");
  });
});
