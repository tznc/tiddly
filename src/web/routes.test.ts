import { describe, expect, it } from "vitest";
import { APP_BASE, APP_ROUTES, APP_SHELL, isAppRoute } from "./routes";

describe("app route table", () => {
  it("serves the app from /_app/", () => {
    expect(APP_BASE).toBe("/_app/");
    expect(APP_SHELL).toBe("/_app/index.html");
  });

  it("lists the app routes", () => {
    expect(APP_ROUTES).toEqual([
      "/try",
      "/sign-out",
      "/auth/callback",
      "/settings/*",
      "/invite/*",
    ]);
  });

  it.each([
    "/try",
    "/sign-out",
    "/auth/callback",
    "/settings",
    "/settings/profile",
    "/settings/a/b",
    "/invite/abc123",
  ])("matches %s", (path) => {
    expect(isAppRoute(path)).toBe(true);
  });

  it.each([
    "/",
    "/dashboard",
    "/sign-in",
    "/sign-up",
    "/dashboard/",
    "/try/",
    "/settings/",
    "/invite/abc/",
    "/trying",
    "/dashboard/x",
    "/auth",
    "/auth/callback/x",
    "/settingsx",
    "/docs/",
    "/_app/index.html",
    "/alice/notes",
  ])("does not match %s", (path) => {
    expect(isAppRoute(path)).toBe(false);
  });
});
