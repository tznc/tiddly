import { describe, expect, it } from "vitest";

import { collectAllTags, filterNoteSummaries, listAllNoteSummaries, mostUsedTags, type AllWikiLike } from "./all-core";

function makeWiki(fields: Record<string, Record<string, unknown>>): AllWikiLike {
  return {
    getTiddler: (title) => (fields[title] ? { fields: fields[title] } : undefined),
    filterTiddlers: () => Object.keys(fields),
  };
}

describe("all-core", () => {
  it("listAllNoteSummaries excludes system/protected titles and sorts newest-first", () => {
    const wiki = makeWiki({
      Alpha: { created: "20250101000000000", tags: "foo bar" },
      Beta: { created: "20250601000000000", tags: "[[multi word]]" },
      "$:/config/Ignored": { created: "20250901000000000" },
    });
    const notes = listAllNoteSummaries(wiki, ["Alpha", "Beta", "$:/config/Ignored"]);
    expect(notes.map((n) => n.title)).toEqual(["Beta", "Alpha"]);
    expect(notes[0].tags).toEqual(["multi word"]);
    expect(notes[1].tags).toEqual(["foo", "bar"]);
  });

  it("listAllNoteSummaries drops syncer titles that are no longer in the wiki", () => {
    const wiki = makeWiki({ Alpha: { created: "20250101000000000" } });
    const notes = listAllNoteSummaries(wiki, ["Alpha", "Deleted"]);
    expect(notes.map((n) => n.title)).toEqual(["Alpha"]);
  });

  it("collectAllTags returns distinct sorted tags", () => {
    const notes = listAllNoteSummaries(
      makeWiki({
        A: { tags: "zeta alpha" },
        B: { tags: "alpha" },
      }),
      ["A", "B"],
    );
    expect(collectAllTags(notes)).toEqual(["alpha", "zeta"]);
  });

  it("mostUsedTags ranks tags by the number of notes, then by name", () => {
    const notes = listAllNoteSummaries(
      makeWiki({
        A: { tags: "rare common beta" },
        B: { tags: "common beta" },
        C: { tags: "common [[two words]] [[two words]]" },
      }),
    );
    expect(mostUsedTags(notes, 3)).toEqual(["common", "beta", "rare"]);
  });

  it("filterNoteSummaries matches title substring case-insensitively", () => {
    const notes = listAllNoteSummaries(
      makeWiki({
        "Project Plan": {},
        Groceries: {},
      }),
      ["Project Plan", "Groceries"],
    );
    expect(filterNoteSummaries(notes, { query: "plan", tags: [] }).map((n) => n.title)).toEqual(["Project Plan"]);
  });

  it("filterNoteSummaries requires every selected tag to be present", () => {
    const notes = listAllNoteSummaries(
      makeWiki({
        A: { tags: "work urgent" },
        B: { tags: "work" },
      }),
      ["A", "B"],
    );
    expect(filterNoteSummaries(notes, { query: "", tags: ["work", "urgent"] }).map((n) => n.title)).toEqual(["A"]);
    expect(
      filterNoteSummaries(notes, { query: "", tags: ["work"] })
        .map((n) => n.title)
        .sort(),
    ).toEqual(["A", "B"]);
  });
});
