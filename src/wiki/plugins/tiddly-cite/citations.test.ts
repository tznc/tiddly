import { describe, expect, it } from "vitest";

import { findCitations, parseCitationGroup } from "./citations";

describe("parseCitationGroup", () => {
  it("reads one key", () => {
    expect(parseCitationGroup("@smith2024")).toEqual([{ key: "smith2024" }]);
  });

  it("reads prefixes, locators, suppressed authors and several keys", () => {
    expect(parseCitationGroup("see @smith2024, p. 12; -@lee2020")).toEqual([
      { key: "smith2024", prefix: "see", suffix: ", p. 12" },
      { key: "lee2020", suppressAuthor: true },
    ]);
  });

  it("keeps internal punctuation in keys but not a trailing full stop", () => {
    expect(parseCitationGroup("@doe:1999.x-y")).toEqual([
      { key: "doe:1999.x-y" },
    ]);
    expect(parseCitationGroup("@doe1999.")).toEqual([
      { key: "doe1999", suffix: "." },
    ]);
  });

  it("rejects groups with a part that cites nothing", () => {
    expect(parseCitationGroup("not a cite")).toBeNull();
    expect(parseCitationGroup("foo; @bar")).toBeNull();
  });
});

describe("findCitations", () => {
  it("finds bracketed groups and bare in-text keys, but not emails or links", () => {
    const text =
      "As [@a; @b, p. 2] show, @c agrees. Mail x@y.com or see [[Link]] and [Pandoc](https://p.org).";
    expect(
      findCitations(text).map(({ source, items }) => ({ source, items })),
    ).toEqual([
      {
        source: "[@a; @b, p. 2]",
        items: [{ key: "a" }, { key: "b", suffix: ", p. 2" }],
      },
      { source: "@c", items: [{ key: "c", authorInText: true }] },
    ]);
  });

  it("reports positions", () => {
    const [match] = findCitations("x [@a] y");
    expect([match.start, match.end]).toEqual([2, 6]);
  });
});
