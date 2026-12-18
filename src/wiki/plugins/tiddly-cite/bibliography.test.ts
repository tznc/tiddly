import { describe, expect, it } from "vitest";

import { bibliographyGroups, cachedEntries } from "./bibliography";

describe("bibliographyGroups", () => {
  it("collects every citation group of the given texts, in order", () => {
    expect(
      bibliographyGroups([
        "See [@a; @b, p. 2].",
        "No cites here.",
        "Again [-@a] and @c.",
      ]),
    ).toEqual([
      [{ key: "a" }, { key: "b", suffix: ", p. 2" }],
      [{ key: "a", suppressAuthor: true }],
      [{ key: "c", authorInText: true }],
    ]);
  });
});

describe("cachedEntries", () => {
  const tiddlers: Record<string, Record<string, string>> = {
    "@b": {
      "cite-entry": "<p>Brown 2019</p>",
      "cite-authors": "Brown, Bo",
      "cite-year": "2019",
    },
    "@a": {
      "cite-entry": "<p>Adams 2021</p>",
      "cite-authors": "Adams, Al",
      "cite-year": "2021",
    },
    "@empty": { "cite-authors": "Zed" },
  };
  const field = (title: string, name: string) => tiddlers[title]?.[name];

  it("lists the cached entries of known keys, sorted by author then year", () => {
    expect(cachedEntries(["b", "a", "unknown", "empty"], field)).toEqual([
      "<p>Adams 2021</p>",
      "<p>Brown 2019</p>",
    ]);
  });
});
