import { describe, expect, it } from "vitest";
import { APP_ROUTES } from "./routes";
import { isValidSlug, isValidUsername } from "./names";

describe("isValidUsername", () => {
  it.each(["alice", "bob-smith", "a1b", "x".repeat(30), "abc-123-def"])(
    "accepts %s",
    (name) => {
      expect(isValidUsername(name)).toBe(true);
    },
  );

  it.each([
    "ab",
    "x".repeat(31),
    "Alice",
    "-alice",
    "alice-",
    "al--ice",
    "al_ice",
    "al.ice",
    "",
    "docs",
    "settings",
    "dashboard",
    "sign-in",
  ])("rejects %s", (name) => {
    expect(isValidUsername(name)).toBe(false);
  });
});

describe("isValidSlug", () => {
  it.each(["a", "notes", "my-notes-2", "x".repeat(64)])(
    "accepts %s",
    (slug) => {
      expect(isValidSlug(slug)).toBe(true);
    },
  );

  it.each(["", "x".repeat(65), "Notes", "-a", "a-", "a--b", "a_b", "a.html"])(
    "rejects %s",
    (slug) => {
      expect(isValidSlug(slug)).toBe(false);
    },
  );
});

// Top-level entries of a Docusaurus build (`ls web/build`), plus /img/. app/
// holds the web app shell (web/plugins/app-shell.ts).
const SITE_BUILD_ENTRIES = [
  "404.html",
  "app",
  "assets",
  "docs",
  "download",
  "favicon.png",
  "img",
  "index.html",
  "logo-dark.png",
  "logo-light.png",
  "sitemap.xml",
  "video",
];

// TODO: run the same names through public.is_valid_username() against the
// local Supabase stack, so the mirror cannot drift from the database.
describe("route names are not usernames", () => {
  const firstSegments = APP_ROUTES.map((route) => route.split("/")[1]);

  it.each([...firstSegments, ...SITE_BUILD_ENTRIES])(
    "%s is not a valid username",
    (name) => {
      expect(isValidUsername(name)).toBe(false);
    },
  );
});
