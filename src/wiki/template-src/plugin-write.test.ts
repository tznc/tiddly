import { describe, expect, it } from "vitest";
import { buildPack } from "./plugin-write";

const TITLE = "$:/plugins/user/habits";
const inner = (fields: Record<string, string>) => JSON.parse(fields.text).tiddlers;

/* How plugin_write turns an agent's edit into a plugin pack. */
describe("buildPack", () => {
  it("creates a pack under the user namespace with relative titles resolved", () => {
    const fields = buildPack(undefined, {
      slug: "habits",
      name: "Habits",
      description: "Habit tracker",
      tiddlers: {
        page: { text: "<$list/>" },
        "$:/plugins/tiddly-app-inbox/styles.css": { type: "text/css", text: "" },
      },
    });
    expect(fields).toEqual({
      title: TITLE,
      type: "application/json",
      "plugin-type": "plugin",
      "plugin-priority": "100",
      name: "Habits",
      description: "Habit tracker",
      version: "0.0.1",
      text: expect.any(String),
    });
    expect(inner(fields)).toEqual({
      [`${TITLE}/page`]: { title: `${TITLE}/page`, text: "<$list/>" },
      "$:/plugins/tiddly-app-inbox/styles.css": {
        title: "$:/plugins/tiddly-app-inbox/styles.css",
        type: "text/css",
        text: "",
      },
    });
  });

  it("refuses a name kept for the built-in plugins", () => {
    expect(() => buildPack(undefined, { slug: "tiddly-app-habits" })).toThrow(/reserved/);
  });

  it("patches an existing pack, removes tiddlers and bumps the version", () => {
    const first = buildPack(undefined, { slug: "habits", tiddlers: { page: { text: "a" }, styles: { text: "b" } } });
    const second = buildPack(first, { slug: "habits", tiddlers: { page: { text: "c" } }, remove: ["styles"] });
    expect(second.version).toBe("0.0.2");
    expect(second.name).toBe("habits");
    expect(inner(second)).toEqual({ [`${TITLE}/page`]: { title: `${TITLE}/page`, text: "c" } });
  });

  it("keeps the fields it does not manage, but none that belong to the saved file", () => {
    const kept = { author: "Ana", dependents: "$:/a", list: "readme", source: "https://x", "core-version": ">=5.3" };
    const saved = {
      ...buildPack(undefined, { slug: "habits" }),
      ...kept,
      revision: "7",
      bag: "default",
      modified: "1",
    };
    const next = buildPack(saved, { slug: "habits" });
    expect(next).toMatchObject(kept);
    expect(Object.keys(next)).not.toEqual(expect.arrayContaining(["revision"]));
    expect(next).not.toHaveProperty("bag");
    expect(next).not.toHaveProperty("modified");
  });

  it.each([
    ["1.4.0", "1.4.1"],
    ["1.4.0-beta.2", "1.4.0-beta.3"],
    ["1.4.0-beta", "1.4.0-beta.1"],
  ])("bumps version %s to %s", (version, next) => {
    expect(buildPack({ version }, { slug: "habits" }).version).toBe(next);
  });

  it("replaces every inner tiddler when asked", () => {
    const first = buildPack(undefined, { slug: "habits", tiddlers: { page: { text: "a" } } });
    const second = buildPack(first, { slug: "habits", replace: true, tiddlers: { other: { text: "b" } } });
    expect(Object.keys(inner(second))).toEqual([`${TITLE}/other`]);
  });

  it("refuses a slug that is not lower-case letters, digits and dashes", () => {
    expect(() => buildPack(undefined, { slug: "../core", tiddlers: {} })).toThrow(
      "slug must be lower-case letters, digits and dashes",
    );
  });
});
