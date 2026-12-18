import { describe, expect, it } from "vitest";

import {
  expandVars,
  findCodeBlocks,
  parseHeaderArgs,
  resolveVars,
  writeResults,
} from "./babel-core";

const doc = [
  "Intro",
  "",
  "```sh :results output replace :name hi",
  "echo hi",
  "```",
  "",
  "```results",
  "hi",
  "```",
  "",
  "```js",
  "not babel",
  "```",
  "",
  "```python :var x=#hi",
  "print(x)",
  "```",
  "tail",
].join("\n");

describe("findCodeBlocks", () => {
  it("finds babel blocks with header args and attached results", () => {
    const blocks = findCodeBlocks(doc);
    expect(blocks.map((block) => block.lang)).toEqual(["sh", "python"]);
    const [sh, py] = blocks;
    expect(sh.headerArgs).toBe(":results output replace :name hi");
    expect(sh.code).toBe("echo hi");
    expect(sh.results?.text).toBe("hi");
    expect(doc.slice(sh.start, sh.end)).toBe(
      "```sh :results output replace :name hi\necho hi\n```",
    );
    expect(py.results).toBeUndefined();
    expect(py.index).toBe(1);
  });

  it("does not attach a results block that follows other text", () => {
    const blocks = findCodeBlocks("```sh\necho\n```\ntext\n```results\nx\n```");
    expect(blocks[0].results).toBeUndefined();
  });

  it("supports longer fences, filter blocks and an unterminated block", () => {
    const text =
      "````node\nconsole.log('```')\n````\n```filter\n[tag[x]]\n```\n```sh\nopen";
    const blocks = findCodeBlocks(text);
    expect(blocks.map((block) => [block.lang, block.code])).toEqual([
      ["node", "console.log('```')"],
      ["filter", "[tag[x]]"],
    ]);
  });
});

describe("parseHeaderArgs", () => {
  it("parses results, vars, dir, timeout and name", () => {
    const args = parseHeaderArgs(
      ':results silent :var a=1 :var b="two words" :var c=Note!caption :var d=[tag[My Tag]] :var e=#prev :var f=[[My Note]]!text :dir sub/dir :timeout 5 :name blk',
    );
    expect(args.results).toEqual({ mode: "silent", insert: "replace" });
    expect(args.vars).toEqual([
      { name: "a", ref: { kind: "literal", value: "1" } },
      { name: "b", ref: { kind: "literal", value: "two words" } },
      { name: "c", ref: { kind: "field", title: "Note", field: "caption" } },
      { name: "d", ref: { kind: "filter", filter: "[tag[My Tag]]" } },
      { name: "e", ref: { kind: "block", name: "prev" } },
      { name: "f", ref: { kind: "field", title: "My Note", field: "text" } },
    ]);
    expect(args.dir).toBe("sub/dir");
    expect(args.timeoutMs).toBe(5000);
    expect(args.name).toBe("blk");
  });

  it("defaults to output replace and accepts append in either order", () => {
    expect(parseHeaderArgs("").results).toEqual({
      mode: "output",
      insert: "replace",
    });
    expect(parseHeaderArgs(":results append").results).toEqual({
      mode: "output",
      insert: "append",
    });
    expect(parseHeaderArgs(":results append output").results).toEqual({
      mode: "output",
      insert: "append",
    });
  });

  it("rejects :results value and malformed vars", () => {
    expect(() => parseHeaderArgs(":results value")).toThrow(/value/);
    expect(() => parseHeaderArgs(":var 1x=2")).toThrow(/var/);
    expect(() => parseHeaderArgs(":var novalue")).toThrow(/var/);
  });
});

describe("resolveVars", () => {
  const ctx = {
    getField: (title: string, field: string) =>
      title === "Note" && field === "caption" ? "Cap" : undefined,
    filter: (filter: string) => (filter === "[tag[x]]" ? ["A", "B"] : []),
  };

  it("resolves every kind of reference", () => {
    const blocks = findCodeBlocks(doc);
    const args = parseHeaderArgs(
      ":var a=1 :var c=Note!caption :var d=[tag[x]] :var e=#hi",
    );
    expect(resolveVars(args.vars, blocks, ctx)).toEqual({
      a: "1",
      c: "Cap",
      d: "A\nB",
      e: "hi",
    });
  });

  it("fails on missing fields and blocks without results", () => {
    const blocks = findCodeBlocks(doc);
    expect(() =>
      resolveVars(parseHeaderArgs(":var c=Nope!x").vars, blocks, ctx),
    ).toThrow(/Nope/);
    expect(() =>
      resolveVars(parseHeaderArgs(":var e=#missing").vars, blocks, ctx),
    ).toThrow(/missing/);
  });
});

describe("expandVars", () => {
  const vars = { a: "it's", b: 'say "hi"\n' };

  it("prepends assignments per language", () => {
    expect(expandVars("sh", "echo $a", vars)).toBe(
      "a='it'\\''s'\nb='say \"hi\"\n'\necho $a",
    );
    expect(expandVars("python", "print(a)", vars)).toBe(
      'a = "it\'s"\nb = "say \\"hi\\"\\n"\nprint(a)',
    );
    expect(expandVars("node", "log(a)", vars)).toBe(
      'const a = "it\'s";\nconst b = "say \\"hi\\"\\n";\nlog(a)',
    );
    expect(expandVars("filter", "[<a>]", vars)).toBe("[<a>]");
    expect(expandVars("sh", "echo", {})).toBe("echo");
  });
});

describe("writeResults", () => {
  it("replaces an existing results block", () => {
    const block = findCodeBlocks(doc)[0];
    const next = writeResults(doc, block, "bye\n", "replace");
    expect(next).toContain("```results\nbye\n```\n\n```js");
    expect(next).not.toContain("```results\nhi\n```");
  });

  it("appends to an existing results block", () => {
    const block = findCodeBlocks(doc)[0];
    expect(writeResults(doc, block, "bye", "append")).toContain(
      "```results\nhi\nbye\n```",
    );
  });

  it("inserts a results block when none exists", () => {
    const block = findCodeBlocks(doc)[1];
    const next = writeResults(doc, block, "out", "replace");
    expect(next.endsWith("```\n\n```results\nout\n```\ntail")).toBe(true);
    expect(findCodeBlocks(next)[1].results?.text).toBe("out");
  });

  it("lengthens the fence when the output contains backticks", () => {
    const text = "```sh\necho\n```";
    const next = writeResults(
      text,
      findCodeBlocks(text)[0],
      "a ```` b",
      "replace",
    );
    expect(next).toBe("```sh\necho\n```\n\n`````results\na ```` b\n`````");
    expect(findCodeBlocks(next)[0].results?.text).toBe("a ```` b");
  });

  it("writes an empty results block for empty output", () => {
    const text = "```sh\ntrue\n```";
    expect(writeResults(text, findCodeBlocks(text)[0], "", "replace")).toBe(
      "```sh\ntrue\n```\n\n```results\n```",
    );
  });
});
