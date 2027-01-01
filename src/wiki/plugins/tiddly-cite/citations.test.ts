import { describe, expect, it } from "vitest";

import { findCitations, parseCitationGroup, stripCode } from "./citations";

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
    expect(parseCitationGroup("@doe:1999.x-y")).toEqual([{ key: "doe:1999.x-y" }]);
    expect(parseCitationGroup("@doe1999.")).toEqual([{ key: "doe1999", suffix: "." }]);
  });

  it("rejects groups with a part that cites nothing", () => {
    expect(parseCitationGroup("not a cite")).toBeNull();
    expect(parseCitationGroup("foo; @bar")).toBeNull();
  });
});

describe("findCitations", () => {
  it("finds bracketed groups and bare in-text keys, but not emails or links", () => {
    const text = "As [@a; @b, p. 2] show, @c agrees. Mail x@y.com or see [[Link]] and [Pandoc](https://p.org).";
    expect(findCitations(text).map(({ source, items }) => ({ source, items }))).toEqual([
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

  it("reads keys with accents and other scripts whole", () => {
    const decomposed = "mu\u0308ller2021";
    const text = `[@müller2021, p. 3] @Ødegaard2019, @${decomposed} and [-@王2020].`;
    expect(findCitations(text).flatMap((citation) => citation.items.map((item) => item.key))).toEqual([
      "müller2021",
      "Ødegaard2019",
      decomposed,
      "王2020",
    ]);
    expect(findCitations("Écrire josé@example.org")).toEqual([]);
  });

  it("does not read an @ after a letter inside brackets", () => {
    expect(findCitations("[send it to bob@example.org today]")).toEqual([]);
    expect(findCitations("[see -@a; @b]")).toHaveLength(1);
  });

  it.each(["[as in (@a)]", "[e.g.,@a]", '["@a"]', "[see *@a*]"])("reads a key after punctuation: %s", (text) => {
    expect(findCitations(text).flatMap((citation) => citation.items.map((item) => item.key))).toEqual(["a"]);
  });

  it("leaves URL paths and escaped @ alone", () => {
    const text = String.raw`https://social.example/@Lee \@Smith [\@Smith] [see \@Smith]`;
    expect(findCitations(text)).toEqual([]);
  });

  it("reads Org citations in raw text without a `cite:` prefix", () => {
    expect(findCitations("[cite:@a] [cite/t:see @b]").map((citation) => citation.items)).toEqual([
      [{ key: "a" }],
      [{ key: "b", prefix: "see" }],
    ]);
  });
});

describe("stripCode", () => {
  const keys = (text: string) =>
    findCitations(stripCode(text)).flatMap((citation) => citation.items.map((item) => item.key));

  it("drops inline code and fenced blocks, closed or not", () => {
    const text = [
      "Type `[@a]` or ``x ` @b``, then @real1.",
      "```md",
      "[@c] fenced",
      "```",
      "  ~~~~",
      "  @d",
      "  ~~~~",
      "[@real2]",
      "```",
      "@e",
    ].join("\n");
    expect(keys(text)).toEqual(["real1", "real2"]);
  });

  it("drops a fenced block in a list numbered with brackets", () => {
    expect(keys("1) ```\n   @a\n   ```\n@b")).toEqual(["b"]);
  });

  it("keeps citations between backticks that open no code span", () => {
    expect(keys("A lone ` then @a.\n\nAnother ` and \\` @b `")).toEqual(["a", "b"]);
  });
});
