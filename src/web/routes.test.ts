import { describe, expect, it } from "vitest";
import { APP_ROUTES } from "./routes";

describe("app route table", () => {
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
