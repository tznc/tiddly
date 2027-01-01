import { describe, expect, it } from "vitest";

import { buildChangeBlocks, diffChars, diffLines, summarizeChange } from "./diff";

describe("diffLines", () => {
  it("marks unchanged text as equal", () => {
    const result = diffLines("one\ntwo\nthree", "one\ntwo\nthree");
    expect(result).toEqual([
      { op: "equal", text: "one" },
      { op: "equal", text: "two" },
      { op: "equal", text: "three" },
    ]);
  });

  it("detects an inserted line", () => {
    const result = diffLines("one\nthree", "one\ntwo\nthree");
    expect(result).toEqual([
      { op: "equal", text: "one" },
      { op: "insert", text: "two" },
      { op: "equal", text: "three" },
    ]);
  });

  it("detects a deleted line", () => {
    const result = diffLines("one\ntwo\nthree", "one\nthree");
    expect(result).toEqual([
      { op: "equal", text: "one" },
      { op: "delete", text: "two" },
      { op: "equal", text: "three" },
    ]);
  });

  it("treats a full replacement as delete-then-insert", () => {
    const result = diffLines("old body", "new body");
    expect(result).toEqual([
      { op: "delete", text: "old body" },
      { op: "insert", text: "new body" },
    ]);
  });

  it("diffs against an empty 'before' as an entirely inserted document", () => {
    const result = diffLines("", "hello\nworld");
    expect(result).toEqual([
      { op: "delete", text: "" },
      { op: "insert", text: "hello" },
      { op: "insert", text: "world" },
    ]);
  });
});

describe("diffChars", () => {
  it("highlights only the changed word, keeping the identical trailing text equal", () => {
    const result = diffChars("First pass at the plan.", "Second pass at the plan.");
    expect(result).toEqual([
      { op: "delete", text: "First" },
      { op: "insert", text: "Second" },
      { op: "equal", text: " pass at the plan." },
    ]);
  });

  it("marks the whole word for a typo, not single letters", () => {
    expect(diffChars("I saw teh cat", "I saw the cat")).toEqual([
      { op: "equal", text: "I saw " },
      { op: "delete", text: "teh" },
      { op: "insert", text: "the" },
      { op: "equal", text: " cat" },
    ]);
  });

  it("splits text written without spaces into words", () => {
    const result = diffChars("私は猫が好きです", "私は犬が好きです");
    expect(result.filter((token) => token.op !== "equal")).toEqual([
      { op: "delete", text: "猫" },
      { op: "insert", text: "犬" },
    ]);
  });

  it("returns a single insert token when diffing against empty text", () => {
    expect(diffChars("", "hello")).toEqual([{ op: "insert", text: "hello" }]);
  });

  it("returns no tokens for two identical strings", () => {
    expect(diffChars("same", "same")).toEqual([{ op: "equal", text: "same" }]);
  });
});

describe("buildChangeBlocks", () => {
  it("keeps unchanged lines as full-document context, not omitted", () => {
    const blocks = buildChangeBlocks("intro\nmiddle\noutro", "intro\nmiddle changed\noutro");
    expect(blocks[0]).toEqual({ kind: "context", text: "intro" });
    expect(blocks[blocks.length - 1]).toEqual({ kind: "context", text: "outro" });
  });

  it("pairs a replaced line into a single modified block with a character-level diff", () => {
    const blocks = buildChangeBlocks("First pass at the plan.", "Second pass at the plan.");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].kind).toBe("modified");
    if (blocks[0].kind === "modified") {
      expect(blocks[0].before).toBe("First pass at the plan.");
      expect(blocks[0].after).toBe("Second pass at the plan.");
      expect(blocks[0].chars.some((token) => token.op === "delete" && token.text === "First")).toBe(true);
      expect(blocks[0].chars.some((token) => token.op === "insert" && token.text === "Second")).toBe(true);
    }
  });

  it("keeps a pure insertion as a whole added block, not paired with an unrelated line", () => {
    const blocks = buildChangeBlocks("one\ntwo", "one\ntwo\nthree");
    expect(blocks).toEqual([
      { kind: "context", text: "one\ntwo" },
      { kind: "added", text: "three" },
    ]);
  });

  it("keeps a pure deletion as a whole removed block", () => {
    const blocks = buildChangeBlocks("one\ntwo\nthree", "one\nthree");
    expect(blocks).toEqual([
      { kind: "context", text: "one" },
      { kind: "removed", text: "two" },
      { kind: "context", text: "three" },
    ]);
  });

  it("pairs replaced lines 1:1 and puts the extra deleted line into its own removed block", () => {
    const blocks = buildChangeBlocks("keep a1\na2\na3", "keep b1");
    expect(blocks).toEqual([
      {
        kind: "modified",
        before: "keep a1",
        after: "keep b1",
        chars: diffChars("keep a1", "keep b1"),
      },
      { kind: "removed", text: "a2\na3" },
    ]);
  });

  it("returns the entire document as a single added block when there is no previous version", () => {
    const blocks = buildChangeBlocks("", "brand new content");
    const rendered = blocks
      .flatMap((block) =>
        block.kind === "modified"
          ? block.chars.filter((c) => c.op !== "delete").map((c) => c.text)
          : block.kind === "added"
            ? [block.text]
            : [],
      )
      .join("");
    expect(rendered).toContain("brand new content");
    expect(blocks.some((block) => block.kind === "context")).toBe(false);
  });

  it("shows a rewritten line as the old line and the new line", () => {
    expect(buildChangeBlocks("Book the hostel.", "Ask Ana about her flat.")).toEqual([
      { kind: "removed", text: "Book the hostel." },
      { kind: "added", text: "Ask Ana about her flat." },
    ]);
  });

  it("keeps the inline highlight when words are only added to a short line", () => {
    expect(buildChangeBlocks("2. eat", "2. eat well")[0].kind).toBe("modified");
  });
});

describe("buildChangeBlocks for Markdown", () => {
  const kinds = (before: string, after: string): string[] =>
    buildChangeBlocks(before, after, true).map((block) => block.kind);

  it("keeps a changed code block whole, blank lines included, and the text after it apart", () => {
    const code = (command: string) => `\`\`\`sh\n${command}\n\nnpm run dev\n\`\`\``;
    const blocks = buildChangeBlocks(`${code("npm install")}\nCall Sam.`, `${code("npm ci")}\nCall Sam.`, true);
    expect(blocks).toMatchObject([
      { kind: "modified", before: code("npm install"), after: code("npm ci") },
      { kind: "context", text: "Call Sam." },
    ]);
    expect(blocks[0]).toHaveProperty("lines");
  });

  it("shows a changed table or list as its source lines", () => {
    const table = "| Item | Price |\n| --- | --- |\n| Milk | 2 |";
    const list = "1. wake\n2. eat\n\n3. leave";
    const blocks = buildChangeBlocks(`${table}\n\n${list}`, `${table}\n| Bread | 3 |\n\n${list} home`, true);
    expect(blocks).toMatchObject([
      { kind: "modified", before: table },
      { kind: "modified", before: list, after: `${list} home` },
    ]);
    expect(blocks.every((block) => "lines" in block)).toBe(true);
  });

  it("highlights words inside a changed paragraph", () => {
    const blocks = buildChangeBlocks("Pack teh camera.", "Pack the camera.", true);
    expect(blocks).toMatchObject([{ kind: "modified" }]);
    expect(blocks[0]).not.toHaveProperty("lines");
  });

  it("still finds a one-word edit in a long paragraph of single-newline lines", () => {
    const lines = Array.from({ length: 60 }, (_, i) => `Entry ${i} we met at the station and talked.`);
    const before = lines.join("\n");
    const after = before.replace("Entry 7 we met", "Entry 7 we saw");
    const blocks = buildChangeBlocks(before, after, true);
    expect(blocks).toMatchObject([{ kind: "modified", before, after }]);
    const chars = blocks[0].kind === "modified" ? blocks[0].chars : [];
    expect(chars.filter((token) => token.op !== "equal")).toEqual([
      { op: "delete", text: "met" },
      { op: "insert", text: "saw" },
    ]);
    const side = (skip: string) => chars.flatMap((token) => (token.op === skip ? [] : token.text)).join("");
    expect([side("insert"), side("delete")]).toEqual([before, after]);
  });

  it("ends on a long single line inside a long paragraph", () => {
    const long = "one two three ".repeat(300);
    const blocks = buildChangeBlocks(`Title\n${long}`, `Title\n${long.replaceAll("two", "2")}\n`, true);
    expect(blocks.length).toBeGreaterThan(0);
  });

  it("does not show blank lines as changes", () => {
    expect(kinds("One.\n\nTwo.\n\n", "One.\n\n\nTwo.")).toEqual(["context"]);
    expect(kinds("", "One.\n\nTwo.")).toEqual(["added"]);
  });

  it("does not pair a paragraph with a code block", () => {
    expect(kinds("Run the build first.", "```\nRun the build first.\n```")).toEqual(["removed", "added"]);
  });

  it("does not take inline code in triple backticks for the start of a code block", () => {
    expect(kinds("```x``` here.\n\nOne.", "```x``` here.\n\nOne.\n\nTwo.")).toEqual(["context", "added"]);
  });
});

describe("a paragraph line with a list added under it", () => {
  it("is compared line by line, so the unchanged line is not removed and added again", () => {
    const [block, ...rest] = buildChangeBlocks("Things to bring:", "Things to bring:\n- map", true);
    expect(rest).toEqual([]);
    expect(block).toMatchObject({
      kind: "modified",
      lines: [
        { kind: "context", text: "Things to bring:" },
        { kind: "added", text: "- map" },
      ],
    });
  });
});

describe("summarizeChange", () => {
  const sum = (before: string, after: string, extra: Record<string, string> = {}) =>
    summarizeChange({ text: before }, { text: after, ...extra }, true);

  it("names the first added words, without Markdown markers", () => {
    expect(sum("Plan.", "Plan.\n\nSam will call.\n\nMore.")).toBe("+ Sam will call.");
    expect(sum("Dinner is at seven.", "Dinner is at eight.")).toBe("+ eight");
    expect(sum("Bring:", "Bring:\n- [ ] map")).toBe("+ map");
  });

  it("quotes the line when the added part alone says nothing", () => {
    expect(sum("We meet Tuesday at the gate", "We meet, Tuesday at the north gate")).toBe("+ north");
    expect(sum("We meet Tuesday", "We meet, Tuesday")).toBe("+ We meet, Tuesday");
    expect(sum("Bring it.\n\n- [ ] map", "Bring it.\n\n- [x] map")).toBe("+ map");
  });

  it("counts removed lines when nothing is added", () => {
    expect(sum("a\n\nb\n\nc", "a")).toBe("2 lines removed");
    expect(sum("Meet at the north gate.", "Meet at the gate.")).toBe("Words removed");
  });

  it("says when only the tags or nothing in the text changed", () => {
    expect(sum("a", "a", { tags: "work" })).toBe("Tags changed");
    expect(sum("a", "a")).toBe("No text change");
  });

  it("does not quote the data of a note that is not text", () => {
    expect(sum("JVBERi0x", "JVBERi0y", { type: "application/pdf" })).toBe("Content changed");
  });
});

describe("long notes", () => {
  const note = (length: number) => Array.from({ length }, (_, i) => (i % 2 ? "" : `line ${i}`));
  const changed = (before: string[], after: string[]) =>
    diffLines(before.join("\n"), after.join("\n")).filter((token) => token.op !== "equal");

  it("shows one added line as one added block", () => {
    for (const length of [800, 20_000]) {
      const before = note(length);
      const blocks = buildChangeBlocks(before.join("\n"), ["new", ...before].join("\n"));
      expect(blocks.map((block) => block.kind)).toEqual(["added", "context"]);
    }
  });

  it("keeps the lines between two edits that are far apart", () => {
    for (const length of [2_000, 20_000]) {
      const before = note(length);
      const after = [...before];
      after[10] = "first edit";
      after[length - 10] = "second edit";
      expect(changed(before, after)).toEqual([
        { op: "delete", text: "line 10" },
        { op: "insert", text: "first edit" },
        { op: "delete", text: `line ${length - 10}` },
        { op: "insert", text: "second edit" },
      ]);
    }
  });

  it("still holds both texts when the note is written anew", () => {
    const before = note(2_000).join("\n");
    const after = note(2_000)
      .map((line) => line && `new ${line}`)
      .reverse()
      .join("\n");
    const tokens = diffLines(before, after);
    const side = (skip: string) =>
      tokens
        .filter((token) => token.op !== skip)
        .map((token) => token.text)
        .join("\n");
    expect(side("insert")).toBe(before);
    expect(side("delete")).toBe(after);
  });

  it("compares a paragraph with a line of very many words", () => {
    const line = (word: string) =>
      Array.from({ length: 100_000 }, (_, i) => (i % 2 ? `w${i}` : `${word}${i}`)).join(" ");
    const blocks = buildChangeBlocks(`Intro\n${line("old")}`, `Intro\n${line("new")}`, true);
    expect(blocks.length).toBeGreaterThan(0);
  });
});
