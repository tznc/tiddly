import { describe, expect, it } from "vitest";

import {
  addCanvasLink,
  CANVAS_TAG,
  cardExcerpt,
  parseLayout,
  placeNode,
  readCanvasLinks,
  removeCanvasLink,
  removeNode,
  renameCanvasLinks,
  renameLinkTargets,
  renameNode,
  rewriteLayout,
  serializeLayout,
} from "./canvas-core";

describe("canvas layout", () => {
  it("parses a JSON data tiddler of title to x,y", () => {
    expect(parseLayout('{"A":"10,20","Note: B":"-5,0"}')).toEqual({ A: { x: 10, y: 20 }, "Note: B": { x: -5, y: 0 } });
  });

  it("skips malformed entries, and reports text it cannot read", () => {
    expect(parseLayout('{"A":"10","B":"x,1","C":3,"D":"4,5"}')).toEqual({ D: { x: 4, y: 5 } });
    expect(parseLayout("not json")).toBeNull();
    expect(parseLayout('{"A":"1,2",}')).toBeNull();
    expect(parseLayout('["A"]')).toBeNull();
    expect(parseLayout("")).toEqual({});
  });

  it("keeps entries it cannot parse when it rewrites a layout", () => {
    const text = rewriteLayout('{"A":"10","B":3,"C":"4,5","D":"6,7"}', (layout) =>
      placeNode(removeNode(layout, "C"), "E", { x: 1, y: 2 }),
    );
    expect(JSON.parse(text ?? "")).toEqual({ A: "10", B: 3, D: "6,7", E: "1,2" });
    expect(rewriteLayout('{"A":"1,2",}', (layout) => layout)).toBeNull();
  });

  it("serializes one entry per line and round-trips", () => {
    const text = serializeLayout({ A: { x: 10, y: 20 }, B: { x: 0, y: -4 } });
    expect(text).toBe('{\n  "A": "10,20",\n  "B": "0,-4"\n}');
    expect(parseLayout(text)).toEqual({ A: { x: 10, y: 20 }, B: { x: 0, y: -4 } });
  });

  it("places, moves and rounds positions without mutating the input", () => {
    const empty = {};
    const placed = placeNode(empty, "A", { x: 10.6, y: -3.2 });
    expect(placed).toEqual({ A: { x: 11, y: -3 } });
    expect(empty).toEqual({});
    expect(placeNode(placed, "A", { x: 0, y: 0 })).toEqual({ A: { x: 0, y: 0 } });
  });

  it("removes and renames nodes", () => {
    const layout = { A: { x: 1, y: 2 }, B: { x: 3, y: 4 } };
    expect(removeNode(layout, "A")).toEqual({ B: { x: 3, y: 4 } });
    expect(renameNode(layout, "A", "C")).toEqual({ C: { x: 1, y: 2 }, B: { x: 3, y: 4 } });
    expect(renameNode(layout, "Missing", "C")).toBe(layout);
  });
});

describe("canvas links in tiddler text", () => {
  it("appends a marked block on the first link", () => {
    expect(addCanvasLink("Body text.", "Thesis map", "Sleep spindles")).toBe(
      'Body text.\n\n<div class="tiddly-canvas-links" data-canvas="Thesis map">[[Sleep spindles]]</div>',
    );
    expect(addCanvasLink("", "Map", "A")).toBe('<div class="tiddly-canvas-links" data-canvas="Map">[[A]]</div>');
  });

  it("adds to the existing block for that canvas and ignores duplicates", () => {
    const once = addCanvasLink("Body", "Map", "A");
    const twice = addCanvasLink(once, "Map", "B");
    expect(twice).toBe('Body\n\n<div class="tiddly-canvas-links" data-canvas="Map">[[A]] [[B]]</div>');
    expect(addCanvasLink(twice, "Map", "A")).toBe(twice);
  });

  it("keeps one block per canvas", () => {
    const text = addCanvasLink(addCanvasLink("Body", "Map", "A"), "Other", "A");
    expect(readCanvasLinks(text, "Map")).toEqual(["A"]);
    expect(readCanvasLinks(text, "Other")).toEqual(["A"]);
    expect(readCanvasLinks(text, "Missing")).toEqual([]);
  });

  it("quotes canvas titles that contain double quotes", () => {
    const text = addCanvasLink("", 'The "big" map', "A");
    expect(text).toBe(`<div class="tiddly-canvas-links" data-canvas='The "big" map'>[[A]]</div>`);
    expect(readCanvasLinks(text, 'The "big" map')).toEqual(["A"]);
  });

  it("keeps one block for a canvas title that has both quotes", () => {
    const canvas = `The "big" map's`;
    const text = addCanvasLink(addCanvasLink("Body", canvas, "A"), canvas, "B");
    expect(readCanvasLinks(text, canvas)).toEqual(["A", "B"]);
    expect(text.match(/<div/g)).toHaveLength(1);
    expect(text).not.toContain("&quot;");
    expect(removeCanvasLink(removeCanvasLink(text, canvas, "A"), canvas, "B")).toBe("Body");
  });

  it("refuses targets that would not survive a [[link]]", () => {
    for (const target of ["Pros | Cons", "a]]b", "a[[b", "Note [1]", "x < y", "two\nlines", "u]]<$button>"]) {
      expect(addCanvasLink("Body", "Map", target)).toBe("Body");
    }
  });

  it("keeps a target with a ']' inside through a second link and a canvas rename", () => {
    const text = addCanvasLink(addCanvasLink("", "Map", "[Draft] Budget"), "Map", "Venue");
    expect(readCanvasLinks(renameCanvasLinks(text, "Map", "Plan"), "Plan")).toEqual(["[Draft] Budget", "Venue"]);
  });

  it("keeps the block after a rename wrote a link widget or a '<' into it", () => {
    const written = `<$link to="Venue [2]"/> [[Cost <x>]] <$link to="""A "b" [3]"""/>`;
    const block = `<div class="tiddly-canvas-links" data-canvas="Map">${written}</div>`;
    const links = ["Venue [2]", "Cost <x>", 'A "b" [3]'];
    expect(readCanvasLinks(block, "Map")).toEqual(links);
    const next = addCanvasLink(block, "Map", "Hall");
    expect(next).toBe(`<div class="tiddly-canvas-links" data-canvas="Map">${written} [[Hall]]</div>`);
  });

  it("reads a label and its title apart", () => {
    const written = `[[the money|Budget]] <$link to="Venue">the hall</$link> <$link to='Plan'/>`;
    const block = `<div class="tiddly-canvas-links" data-canvas="Map">${written}</div>`;
    expect(readCanvasLinks(block, "Map")).toEqual(["Budget", "Venue", "Plan"]);
    expect(addCanvasLink(block, "Map", "Venue")).toBe(block);
  });

  it("reads a widget whose title ends with a quote", () => {
    const block = `<div class="tiddly-canvas-links" data-canvas="Map"><$link to="""a|say "hi""""/></div>`;
    expect(readCanvasLinks(block, "Map")).toEqual(['a|say "hi"']);
  });

  it("changes only the link it adds or removes, or the canvas name", () => {
    const block = (inner: string, canvas = "Map") =>
      `A\n\n<div class="tiddly-canvas-links" data-canvas="${canvas}">${inner}</div>\n\nZ`;
    const words = `See [[the money|Budget]],  then <$link to="Venue">the hall</$link>.`;
    expect(addCanvasLink(block(words), "Map", "Hall")).toBe(block(`${words} [[Hall]]`));
    expect(addCanvasLink(block("\n[[A]]\n"), "Map", "B")).toBe(block("\n[[A]] [[B]]\n"));
    expect(removeCanvasLink(block("[[A]] and [[B]]."), "Map", "A")).toBe(block("and [[B]]."));
    expect(removeCanvasLink(block("[[A]] and [[B]]."), "Map", "B")).toBe(block("[[A]] and."));
    expect(removeCanvasLink(block(words), "Map", "Budget")).toBe(
      block(words.replace("[[the money|Budget]]", "the money")),
    );
    expect(removeCanvasLink(block("see [[A]]"), "Map", "A")).toBe(block("see"));
    expect(removeCanvasLink(block("[[A]] [[A]]"), "Map", "A")).toBe("A\n\nZ");
    expect(renameCanvasLinks(block(` ${words}\n`), "Map", "Plan")).toBe(block(` ${words}\n`, "Plan"));
  });

  it("reads a large note in little time, also one full of openers", () => {
    const opener = '<div class="tiddly-canvas-links" data-canvas="Map">';
    for (const piece of ["[", "[[", "[[a", "[[|", "<", '<$link to="', '<$link to="a">', "word "]) {
      const text = `${opener}${piece.repeat(Math.ceil(1_000_000 / piece.length))}</div>`;
      const start = performance.now();
      readCanvasLinks(text, "Map");
      readCanvasLinks(piece.repeat(Math.ceil(1_000_000 / piece.length)), "Map");
      expect(performance.now() - start, piece).toBeLessThan(500);
    }
  });

  it("removes very many links in one pass", () => {
    const text = `<div class="tiddly-canvas-links" data-canvas="Map">${"[[a]] ".repeat(170_000)}</div>`;
    const start = performance.now();
    expect(removeCanvasLink(text, "Map", "a")).toBe("");
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("changes only the renamed target of a block, and keeps the words around it", () => {
    const block = (inner: string) => `<div class="tiddly-canvas-links" data-canvas="Map">${inner}</div>`;
    const inner = (title: string) => `See [[the money|${title}]],  then <$link to="Venue">the hall</$link> [[Plan]]\n`;
    expect(renameLinkTargets(block(inner("Budget")), "Budget", "Costs")).toBe(block(inner("Costs")));
    expect(renameLinkTargets(block(inner("Budget")), "Venue", "Hall")).toBe(
      block(inner("Budget").replace('to="Venue"', 'to="Hall"')),
    );
    expect(renameLinkTargets(block(inner("Budget")), "Budget", "A [1]")).toBe(
      block(inner("Budget").replace("[[the money|Budget]]", '<$link to="A [1]">the money</$link>')),
    );
    expect(renameLinkTargets(block("x [[A]] y [[B]]"), "A", 'Q "[[" z')).toBe(
      block(`x <$link to="""Q "[[" z"""/> y [[B]]`),
    );
    expect(renameLinkTargets(block("[[A]] and [[B]]"), "A", "B")).toBe(block("and [[B]]"));
    expect(renameLinkTargets(block("[[my words|A]], [[B]] end"), "A", "B")).toBe(block("[[my words|B]], end"));
    expect(renameLinkTargets(block("[[x|A]] [[y|B]]"), "A", "B")).toBe(block("[[x|B]] y"));
  });

  it("keeps the whole of a label that starts with the title", () => {
    const block = (inner: string) => `<div class="tiddly-canvas-links" data-canvas="Map">${inner}</div>`;
    for (const link of ["[[Paris in spring|Paris]]", '<$link to="Paris">Paris in spring</$link>']) {
      expect(removeCanvasLink(block(`${link} [[B]]`), "Map", "Paris")).toBe(block("Paris in spring [[B]]"));
    }
  });

  it("reads a block whose canvas name an older version wrote with entities", () => {
    const canvas = `Bob's "big" map`;
    const old = '<div class="tiddly-canvas-links" data-canvas="Bob\'s &quot;big&quot; map">[[A]]</div>';
    expect(readCanvasLinks(old, canvas)).toEqual(["A"]);
    expect(addCanvasLink(old, canvas, "B")).toBe(old.replace("[[A]]", "[[A]] [[B]]"));
    expect(removeCanvasLink(old, canvas, "A")).toBe("");
    expect(readCanvasLinks(renameCanvasLinks(old, canvas, "Plan"), "Plan")).toEqual(["A"]);
  });

  it("keeps the paragraphs around a removed block apart", () => {
    const block = '<div class="tiddly-canvas-links" data-canvas="Map">[[A]]</div>';
    for (const gap of ["\n", "\n\n", "\r\n\r\n"]) {
      expect(removeCanvasLink(`Before\n\n${block}${gap}After`, "Map", "A")).toBe("Before\n\nAfter");
    }
    expect(removeCanvasLink(`${block}\nAfter`, "Map", "A")).toBe("After");
    expect(removeCanvasLink(`See ${block} here`, "Map", "A")).toBe("See here");
  });

  it("reads a block with a renamed title that holds a div tag", () => {
    const block = '<div class="tiddly-canvas-links" data-canvas="Map">[[a <div> b</div>]] [[C]]</div>';
    expect(readCanvasLinks(block, "Map")).toEqual(["a <div> b</div>", "C"]);
    expect(cardExcerpt({ text: `Body ${block}` })).toBe("Body");
  });

  it("reads blocks that never end, full of '<' or openers inside [[ ]], in little time", () => {
    const opener = '<div class="tiddly-canvas-links" data-canvas="C">';
    const start = performance.now();
    for (const inner of [`${"[[x < y]] ".repeat(30)}<div>`, `[[${"<b ".repeat(30)}]]`]) {
      expect(readCanvasLinks(opener + inner, "C")).toEqual([]);
      expect(cardExcerpt({ text: opener + inner })).not.toBe("");
    }
    expect(readCanvasLinks(`${opener}${"[[x < y]] ".repeat(30)}</div>`, "C")).toEqual(["x < y"]);
    expect(readCanvasLinks(`[[${`]][[${opener}`.repeat(2000)}]]`, "C")).toEqual([]);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("removes a link, and the block when it is empty", () => {
    const text = addCanvasLink(addCanvasLink("Body", "Map", "A"), "Map", "B");
    const one = removeCanvasLink(text, "Map", "A");
    expect(readCanvasLinks(one, "Map")).toEqual(["B"]);
    expect(removeCanvasLink(one, "Map", "B")).toBe("Body");
    expect(removeCanvasLink("Body", "Map", "B")).toBe("Body");
  });

  it("follows a renamed canvas and leaves other canvases' links alone", () => {
    const text = addCanvasLink(addCanvasLink("Body", "Map", "B"), "Other", "C");
    const renamed = renameCanvasLinks(text, "Map", 'The "new" map');
    expect(readCanvasLinks(renamed, 'The "new" map')).toEqual(["B"]);
    expect(readCanvasLinks(renamed, "Map")).toEqual([]);
    expect(readCanvasLinks(renamed, "Other")).toEqual(["C"]);
    expect(renameCanvasLinks("Body", "Map", "Atlas")).toBe("Body");
  });

  it("leaves ordinary links outside the block alone", () => {
    const text = addCanvasLink("See [[A]].", "Map", "A");
    expect(removeCanvasLink(text, "Map", "A")).toBe("See [[A]].");
  });
});

describe("cardExcerpt", () => {
  it("strips wikitext markup and canvas link blocks", () => {
    const text = addCanvasLink("! Heading\nSee [[the paper|Walker 2017]] and ''bold'' //it//.", "Map", "B");
    expect(cardExcerpt({ text })).toBe("Heading See the paper and bold it.");
  });

  it("cuts long text on a word boundary", () => {
    expect(cardExcerpt({ text: "one two three four" }, 12)).toBe("one two…");
  });

  it("names the kind of a note whose text is data", () => {
    const text = addCanvasLink("JVBERi0xLjcKJeLjz9MK".repeat(100), "Map", "B");
    expect(cardExcerpt({ type: "application/pdf", text })).toBe("PDF");
    expect(cardExcerpt({ type: "image/png", text: "iVBORw0KGgoAAAANSUhEUg==" })).toBe("Image");
    expect(cardExcerpt({ type: "application/json", tags: [CANVAS_TAG], text: '{"A":"0,0"}' })).toBe("Canvas");
  });

  it("knows a canvas by its exact tag, in an array or a string", () => {
    for (const tags of [CANVAS_TAG, `[[a b]] ${CANVAS_TAG}`, `[[${CANVAS_TAG}]]`, ["a", CANVAS_TAG]]) {
      expect(cardExcerpt({ tags, text: "Body" })).toBe("Canvas");
    }
    for (const tags of [`${CANVAS_TAG}X`, [`${CANVAS_TAG}X`], `[[not ${CANVAS_TAG} either]]`]) {
      expect(cardExcerpt({ tags, text: "Body" })).toBe("Body");
    }
  });
});
