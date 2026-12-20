import { describe, expect, it } from "vitest";
import { APP_BASE, APP_ROUTES, APP_SHELL } from "./routes";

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
});
