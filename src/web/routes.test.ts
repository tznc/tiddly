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
      "/sign-in",
      "/sign-up",
      "/sign-out",
      "/auth/callback",
      "/dashboard",
      "/settings/*",
      "/invite/*",
    ]);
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
    "/settings/a/b",
    "/invite/abc123",
  ])("matches %s", (path) => {
    expect(isAppRoute(path)).toBe(true);
  });

  it.each([
    "/",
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
