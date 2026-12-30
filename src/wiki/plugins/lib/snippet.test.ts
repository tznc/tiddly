import { describe, expect, it, vi } from "vitest";

import cases from "../../../../src-tauri/tests/fixtures/org/preview-cases.json";
import { notePreview, orgBacklinkSnippet, orgSnippet, toPlainSnippet } from "./snippet";

describe("toPlainSnippet", () => {
  it("unescapes escaped brackets and flattens wiki links", () => {
    expect(toPlainSnippet("and \\[\\[Vector Indexing\\]\\].")).toBe("and Vector Indexing.");
  });

  it("uses the display part from piped wiki links", () => {
    expect(toPlainSnippet("[[Readable Label|ActualTarget]]")).toBe("Readable Label");
  });

  it("reads the character codes that the Markdown editor saves", () => {
    expect(toPlainSnippet("&nbsp;&nbsp;in, **end.**&#110;ext\n\n- [ ] &#32;")).toBe("in, end.next");
  });

  it("strips common inline formatting markers", () => {
    expect(toPlainSnippet("''bold'' //italics// __under__ ~~strike~~")).toBe("bold italics under strike");
    expect(toPlainSnippet("**bold** *it* _em_ `code` snake_case_name 2 * 3 * 4")).toBe(
      "bold it em code snake_case_name 2 * 3 * 4",
    );
  });

  it("strips heading, list, task, quote and rule marks of both syntaxes", () => {
    expect(toPlainSnippet("# Heading\n\n- [ ] one\n- [x] two\n1. three\n> quoted\n---\n```js\ncode\n```")).toBe(
      "Heading one two three quoted code",
    );
    expect(toPlainSnippet("!! Plan\n* alpha\n** beta\n# gamma\n; term\n: meaning\n<<<\nsaid\n<<<")).toBe(
      "Plan alpha beta gamma term meaning said",
    );
  });

  it("keeps the words of Markdown and external links, and keeps URLs", () => {
    expect(toPlainSnippet("a [link](#Plain%20note) ![cat](cat.png) [ext[site|https://a.example]]")).toBe(
      "a link cat site",
    );
    expect(toPlainSnippet("see https://a.example/x")).toBe("see https://a.example/x");
  });

  it("drops widgets, macros, transclusions and HTML tags, and keeps the text between them", () => {
    expect(
      toPlainSnippet(
        '\\define x() y\n<$list filter="[tag[a]]">\nrow <<now>>\n</$list> {{Other}} {{{ [all[]] }}}<br/><!-- no -->',
      ),
    ).toBe("row");
    expect(toPlainSnippet("1 < 2 and 3 > 2")).toBe("1 < 2 and 3 > 2");
  });

  it("reads a LaTeX line full of backslashes without exponential backtracking", () => {
    const line = `\\[ ${"\\frac{a}{b} ".repeat(26)}\\]`;
    const start = performance.now();
    expect(toPlainSnippet(line)).toContain("\\frac{a}{b}");
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("notePreview", () => {
  it.each([
    ["application/pdf", "PDF"],
    ["application/vnd.excalidraw+json", "Drawing"],
    ["image/png", "Image"],
    ["audio/mpeg", "Audio"],
    ["video/mp4", "Video"],
  ])("names a %s note instead of showing its data", (type, name) => {
    expect(notePreview({ type, text: "JVBERi0xLjc=" })).toBe(name);
  });

  it("names an outline host with no words of its own", () => {
    expect(notePreview({ text: "<$tiddly-bullets-outline/>\n" })).toBe("Outline");
    expect(notePreview({ text: "Trip ideas\n\n<$tiddly-bullets-outline/>" })).toBe("Trip ideas");
  });

  it.each(["text/x-markdown", "text/markdown"])("shows the words of a %s note", (type) => {
    expect(notePreview({ type, text: "# Plan\n\n**bold** [link](#there)" })).toBe("Plan bold link");
  });

  it("leaves code as it is", () => {
    expect(notePreview({ type: "application/javascript", text: "// note\nx = a ** 2;" })).toBe("// note x = a ** 2;");
  });
});

/** The cases are shared with the Rust backlink preview, in `app_core/org/words.rs`. */
describe("orgSnippet", () => {
  it.each(cases)("$name", ({ text, config, words }) => {
    expect(orgSnippet(text, config)).toBe(words);
  });

  it("is what an Org note previews as, with the wiki's states", () => {
    vi.stubGlobal("$tw", { wiki: { getTiddlerText: () => "HOLD | DROPPED" } });
    expect(notePreview({ type: "text/x-org", text: "#+TITLE: x\n* HOLD Call" })).toBe("Call");
    expect(orgBacklinkSnippet("* HOLD Call [[Plan]]", "Plan")).toBe("Call Plan");
    vi.unstubAllGlobals();
  });

  it("reads hostile text quickly", () => {
    const start = performance.now();
    for (const piece of ["*a ", ":a:\n", "[[", " \t", "#+begin_x\n"]) orgSnippet(piece.repeat(20_000));
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it.each(["[[Plan]]", "[[Plan][the roses]]", "[[file:dir/Plan.org::*Beds][the roses]]"])(
    "centres a backlink excerpt on %s",
    (link) => {
      const far = "word ".repeat(100);
      const snippet = orgBacklinkSnippet(`* TODO ${far}\nnear ${link} after\n${far}`, "Plan");
      expect(snippet).toMatch(/^\.\.\. .*near (Plan|the roses) after.* \.\.\.$/);
    },
  );
});
