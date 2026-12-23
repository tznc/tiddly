import { describe, expect, it } from "vitest";
import { homeTiles, parseLinks, readTiles, sizeChoices } from "./dashboard-core";

const attr = (value: string) => ({ type: "string", value });
const tile = (attributes: Record<string, string>) => ({
  type: "tile",
  attributes: Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name, attr(value)])),
});

describe("readTiles", () => {
  it("reads tiles in order, also from inside a paragraph", () => {
    const nodes = [
      { type: "text", text: "\n" },
      tile({ show: "$:/a", size: "wide" }),
      { type: "element", tag: "p", children: [tile({ note: "Weekly plan" }), tile({ list: "[tag[A]]", title: "A" })] },
    ];
    expect(readTiles(nodes)).toEqual([
      { show: "$:/a", size: "wide" },
      { note: "Weekly plan" },
      { list: "[tag[A]]", title: "A" },
    ]);
  });

  it("leaves out attributes that are not plain text", () => {
    expect(readTiles([{ type: "tile", attributes: { note: attr("A"), title: { type: "macro" } } }])).toEqual([
      { note: "A" },
    ]);
  });
});

describe("homeTiles", () => {
  const registered = [
    { title: "$:/a", hidden: false },
    { title: "$:/b", hidden: true },
    { title: "$:/c", hidden: false },
  ];

  it("shows every registered tile that is not hidden when Home lists none", () => {
    expect(homeTiles([], registered)).toEqual([{ show: "$:/a" }, { show: "$:/c" }]);
  });

  it("puts listed tiles first and adds a newly installed tile at the end", () => {
    expect(homeTiles([{ show: "$:/c", size: "full" }, { show: "$:/b" }, { note: "Plan" }], registered)).toEqual([
      { show: "$:/c", size: "full" },
      { note: "Plan" },
      { show: "$:/a" },
    ]);
  });
});

describe("sizeChoices", () => {
  it("offers only sizes that look different, and always the tile's own", () => {
    expect(sizeChoices(1, "wide")).toEqual([]);
    expect(sizeChoices(2, "")).toEqual(["", "wide"]);
    expect(sizeChoices(2, "full")).toEqual(["", "full"]);
    expect(sizeChoices(3, "")).toEqual(["", "wide", "full"]);
  });
});

describe("parseLinks", () => {
  it("splits note titles and web addresses", () => {
    expect(parseLinks("[[Reading list]] Shop https://example.com/a")).toEqual([
      { label: "Reading list", title: "Reading list" },
      { label: "Shop", title: "Shop" },
      { label: "example.com/a", href: "https://example.com/a" },
    ]);
  });

  it("does not turn a script address into a link", () => {
    expect(parseLinks("javascript:alert(1)")).toEqual([{ label: "javascript:alert(1)", title: "javascript:alert(1)" }]);
  });
});
