import { describe, expect, it } from "vitest";

import { expandVars, findCodeBlocks, parseHeaderArgs, resolveVars, writeResults } from "./babel-core";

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
    expect(doc.slice(sh.start, sh.end)).toBe("```sh :results output replace :name hi\necho hi\n```");
    expect(py.results).toBeUndefined();
    expect(py.index).toBe(1);
  });

  it("does not attach a results block that follows other text", () => {
    const blocks = findCodeBlocks("```sh\necho\n```\ntext\n```results\nx\n```");
    expect(blocks[0].results).toBeUndefined();
  });

  it("supports longer fences, filter blocks and an unterminated block", () => {
    const text = "````node\nconsole.log('```')\n````\n```filter\n[tag[x]]\n```\n```sh\nopen";
    const blocks = findCodeBlocks(text);
    expect(blocks.map((block) => [block.lang, block.code])).toEqual([
      ["node", "console.log('```')"],
      ["filter", "[tag[x]]"],
    ]);
  });
});

describe("findCodeBlocks in lists and quotes", () => {
  it.each([
    ["a list item", "- first\n\n  ```sh\n  if a; then\n    b\n\n  fi\n  ```", "  "],
    ["the marker line", "1. ```sh\n   if a; then\n     b\n\n   fi\n   ```", "   "],
    ["a nested list", "- a\n  - b\n\n    ```sh\n    if a; then\n      b\n\n    fi\n    ```", "    "],
    ["a quote", "> ```sh\n> if a; then\n>   b\n>\n> fi\n> ```", "> "],
    ["a quote in a list", "- a\n\n  > ```sh\n  > if a; then\n  >   b\n  >\n  > fi\n  > ```", "  > "],
    ["a list in a quote", "> - a\n>\n>   ```sh\n>   if a; then\n>     b\n>\n>   fi\n>   ```", ">   "],
    ["a tab-indented list item", "- a\n\n\t```sh\n\tif a; then\n\t  b\n\n\tfi\n\t```", "\t"],
    ["a tab-indented nested list", "- a\n\t- b\n\n\t\t```sh\n\t\tif a; then\n\t\t  b\n\n\t\tfi\n\t\t```", "\t\t"],
    ["a marker line with a tab", "-\t```sh\n\tif a; then\n\t  b\n\n\tfi\n\t```", " \t"],
  ])("reads a block in %s and writes its results there", (_, text, prefix) => {
    const [block] = findCodeBlocks(text);
    expect(block.code).toBe("if a; then\n  b\n\nfi");

    const next = writeResults(text, block, "x\n\n  y\n", "replace");
    const results = ["```results", "x", "", "  y", "```"].map((line) => (line ? prefix + line : prefix.trimEnd()));
    expect(next).toBe(`${text}\n${prefix.trimEnd()}\n${results.join("\n")}`);
    const [ran] = findCodeBlocks(next);
    expect(ran.results?.text).toBe("x\n\n  y");
    expect(writeResults(next, ran, "x\n\n  y\n", "replace")).toBe(next);
  });

  it("counts blocks in lists and quotes in order", () => {
    const text = "- a\n\n  ```sh\n  one\n  ```\n\n> ```sh\n> two\n> ```\n\n```sh\nthree\n```";
    expect(findCodeBlocks(text).map((block) => block.code)).toEqual(["one", "two", "three"]);
  });

  it("closes a tab-indented fence and reads the blocks after it", () => {
    const text = "- a\n\n\t```sh\n\techo tab\n\t```\n\n```sh\necho top\n```";
    expect(findCodeBlocks(text).map((block) => block.code)).toEqual(["echo tab", "echo top"]);
  });

  it("takes two columns of a tab for the list and leaves two in the code", () => {
    expect(findCodeBlocks("- a\n\n  ```sh\n\tone\n  \ttwo\n  ```")[0].code).toBe("  one\n\ttwo");
  });

  it.each([["Text\n\n    ```sh\n    rm\n    ```"], ["Text\n\n\t```sh\n\trm\n\t```"]])(
    "leaves a fence that Markdown shows as text %#",
    (text) => {
      expect(findCodeBlocks(text)).toEqual([]);
    },
  );

  it("goes on after a fence that its list or quote leaves open", () => {
    const text = "> ```sh\n> open\n\n- ```sh\n  open\ntext\n\n```sh\nthree\n```";
    expect(findCodeBlocks(text).map((block) => block.code)).toEqual(["three"]);
  });

  it.each([
    ["```sh\na\n```\n\n> ```results\n> x\n> ```"],
    ["> ```sh\n> a\n> ```\n\n```results\nx\n```"],
    ["> ```sh\n> a\n> ```\n\n> ```results\n> x\n> ```"],
    ["- ```sh\n  a\n  ```\n\n```results\nx\n```"],
  ])("does not attach results of another list or quote %#", (text) => {
    expect(findCodeBlocks(text)[0].results).toBeUndefined();
  });
});

describe("findCodeBlocks agrees with markdown-it on containers", () => {
  it.each([
    [
      "a quote and a fence in a nested item",
      "1. a\n   - b\n\n     > note\n\n     ```bash\n     echo NESTED\n     ```\n\n```bash\necho TOP\n```\n",
      ["echo NESTED", "echo TOP"],
    ],
    ["a quote in a deeply indented item", "- a\n  - b\n\n    > q\n\n    ```sh\n    nested\n    ```", ["nested"]],
    ["a quote on the marker line", "- > ```sh\n  > q\n  > ```\n\n```sh\ntop\n```", ["q", "top"]],
  ])("reads the blocks after %s", (_, text, code) => {
    expect(findCodeBlocks(text).map((block) => block.code)).toEqual(code);
  });

  it("keeps the spaces of earlier results in a quote written without a space", () => {
    const code = ">```sh\n>echo\n>```";
    const once = writeResults(code, findCodeBlocks(code)[0], "  4 a", "append");
    const twice = writeResults(once, findCodeBlocks(once)[0], "  4 a", "append");
    expect(findCodeBlocks(twice)[0].results?.text).toBe("  4 a\n  4 a");
  });

  it("writes results into a quote on the marker line", () => {
    const text = "- > ```sh\n  > q\n  > ```";
    const next = writeResults(text, findCodeBlocks(text)[0], "x", "replace");
    expect(next).toBe(`${text}\n  >\n  > \`\`\`results\n  > x\n  > \`\`\``);
    expect(findCodeBlocks(next)[0].results?.text).toBe("x");
  });

  it.each(["* * *", "- - -", "***", "- item\n\n* * *"])("does not read %j as a list", (rule) => {
    expect(findCodeBlocks(`${rule}\n\n    \`\`\`sh\n    x\n    \`\`\``)).toEqual([]);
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

  it("takes :results value, and the last of two modes", () => {
    expect(parseHeaderArgs(":results value append").results).toEqual({ mode: "value", insert: "append" });
    expect(parseHeaderArgs(":results value :results output").results.mode).toBe("output");
  });

  it("names a session, and :session none turns off one from the file", () => {
    const session = (raw: string) => parseHeaderArgs(raw).session;
    expect([":session", ":session a", ":session a :session none", ""].map(session)).toEqual([
      "default",
      "a",
      undefined,
      undefined,
    ]);
  });

  it("rejects unknown :results and malformed vars", () => {
    expect(() => parseHeaderArgs(":results table")).toThrow(/table/);
    expect(() => parseHeaderArgs(":var 1x=2")).toThrow(/var/);
    expect(() => parseHeaderArgs(":var novalue")).toThrow(/var/);
  });
});

describe("resolveVars", () => {
  const ctx = {
    getField: (title: string, field: string) => (title === "Note" && field === "caption" ? "Cap" : undefined),
    filter: (filter: string) => (filter === "[tag[x]]" ? ["A", "B"] : []),
  };

  it("resolves every kind of reference", () => {
    const blocks = findCodeBlocks(doc);
    const args = parseHeaderArgs(":var a=1 :var c=Note!caption :var d=[tag[x]] :var e=#hi");
    expect(resolveVars(args.vars, blocks, ctx)).toEqual({
      a: "1",
      c: "Cap",
      d: "A\nB",
      e: "hi",
    });
  });

  it("fails on missing fields and blocks without results", () => {
    const blocks = findCodeBlocks(doc);
    expect(() => resolveVars(parseHeaderArgs(":var c=Nope!x").vars, blocks, ctx)).toThrow(/Nope/);
    expect(() => resolveVars(parseHeaderArgs(":var e=#missing").vars, blocks, ctx)).toThrow(/missing/);
  });
});

describe("expandVars", () => {
  const vars = { a: "it's", b: 'say "hi"\n' };

  it("prepends assignments per language", () => {
    expect(expandVars("sh", "echo $a", vars)).toBe("a='it'\\''s'\nb='say \"hi\"\n'\necho $a");
    expect(expandVars("python", "print(a)", vars)).toBe('a = "it\'s"\nb = "say \\"hi\\"\\n"\nprint(a)');
    expect(expandVars("node", "log(a)", vars)).toBe('const a = "it\'s";\nconst b = "say \\"hi\\"\\n";\nlog(a)');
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
    expect(writeResults(doc, block, "bye", "append")).toContain("```results\nhi\nbye\n```");
  });

  it("inserts a results block when none exists", () => {
    const block = findCodeBlocks(doc)[1];
    const next = writeResults(doc, block, "out", "replace");
    expect(next.endsWith("```\n\n```results\nout\n```\ntail")).toBe(true);
    expect(findCodeBlocks(next)[1].results?.text).toBe("out");
  });

  it("lengthens the fence when the output contains backticks", () => {
    const text = "```sh\necho\n```";
    const next = writeResults(text, findCodeBlocks(text)[0], "a ```` b", "replace");
    expect(next).toBe("```sh\necho\n```\n\n`````results\na ```` b\n`````");
    expect(findCodeBlocks(next)[0].results?.text).toBe("a ```` b");
  });

  it("writes an empty results block for empty output", () => {
    const text = "```sh\ntrue\n```";
    expect(writeResults(text, findCodeBlocks(text)[0], "", "replace")).toBe("```sh\ntrue\n```\n\n```results\n```");
  });
});
