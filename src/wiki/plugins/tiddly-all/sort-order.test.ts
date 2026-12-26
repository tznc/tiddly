import { describe, expect, it } from "vitest";

import { listZettelTitles } from "../tiddly-zettelkasten/zettel-core";
import { listAllNoteSummaries, type AllWikiLike } from "./all-core";

const dayInDecember2026 = (n: number) => new Date(Date.UTC(2026, 11, n, 12));

function makeWiki(fields: Record<string, Record<string, unknown>>): AllWikiLike {
  return {
    getTiddler: (title) => (fields[title] ? { fields: fields[title] } : undefined),
    filterTiddlers: () => Object.keys(fields),
  };
}

const wiki = makeWiki({
  Thursday: { created: dayInDecember2026(24), modified: dayInDecember2026(24) },
  Saturday: { created: dayInDecember2026(26), modified: dayInDecember2026(26) },
  Wednesday: { created: dayInDecember2026(23), modified: dayInDecember2026(23) },
  "Old but edited": { created: dayInDecember2026(1), modified: dayInDecember2026(25) },
  Broken: { modified: new Date("nope") },
});
const expected = ["Saturday", "Old but edited", "Thursday", "Wednesday", "Broken"];

describe("newest-first lists", () => {
  it("All sorts by last change, not by weekday name", () => {
    expect(listAllNoteSummaries(wiki).map((n) => n.title)).toEqual(expected);
  });

  it("Zettelkasten uses the same order", () => {
    expect(listZettelTitles(wiki)).toEqual(expected);
  });
});
