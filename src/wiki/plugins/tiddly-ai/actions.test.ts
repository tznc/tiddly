import { describe, expect, it } from "vitest";

import { applyActionResult, buildActionPrompt } from "./actions";

describe("buildActionPrompt", () => {
  it("includes the tiddler title and text for each action", () => {
    for (const id of ["summarize", "rewrite", "tags"] as const) {
      const prompt = buildActionPrompt(id, {
        title: "Note",
        text: "Body text",
      });
      expect(prompt).toContain('"Note"');
      expect(prompt).toContain("Body text");
    }
  });

  it("tells the tag action which tags already exist", () => {
    expect(
      buildActionPrompt("tags", {
        title: "Note",
        text: "x",
        tags: ["Ideas", "Open Questions"],
      }),
    ).toContain("Ideas, Open Questions");
  });
});

describe("note types", () => {
  it("refuses every action on a note whose text is data", () => {
    for (const type of ["application/pdf", "image/png", "application/vnd.excalidraw+json"]) {
      for (const id of ["summarize", "rewrite", "tags"] as const) {
        expect(() => buildActionPrompt(id, { title: "Note", type, text: "JVBERi0x" })).toThrow(/text notes only/);
      }
    }
  });

  it("names the note's markup", () => {
    expect(
      buildActionPrompt("rewrite", {
        title: "Note",
        type: "text/x-markdown",
        text: "x",
      }),
    ).toContain("Markdown");
    expect(buildActionPrompt("rewrite", { title: "Note", text: "x" })).toContain("TiddlyWiki wikitext");
  });

  it("sends the bullets of an outline note, and refuses to rewrite it", () => {
    const notes: Record<string, Record<string, unknown>> = {
      Groceries: { text: "from the market", list: ["Apples", "Groceries"] },
      Apples: { type: "application/pdf", text: "JVBERi0x" },
    };
    const fields = {
      title: "Outline",
      text: "Intro\n\n<$tiddly-bullets-outline/>",
      list: "Groceries Milk",
    };
    const prompt = buildActionPrompt("summarize", fields, (title) => notes[title]);
    expect(prompt).toContain("Intro\n\n- Groceries\n  from the market\n  - Apples\n- Milk");
    expect(prompt).not.toContain("tiddly-bullets-outline");
    expect(prompt).not.toContain("JVBERi0x");
    expect(() => buildActionPrompt("rewrite", fields)).toThrow(/outline/i);
  });
});

describe("applyActionResult", () => {
  it("summarize quotes the reply above the text, in the note's markup", () => {
    expect(applyActionResult("summarize", { text: "x" }, "  One.\n\nTwo.  ")).toEqual({ text: "> One.\n> Two.\n\nx" });
    expect(applyActionResult("summarize", { type: "text/x-org", text: "x" }, "One.")).toEqual({
      text: "#+begin_quote\nOne.\n#+end_quote\n\nx",
    });
  });

  it("rewrite replaces the text", () => {
    expect(applyActionResult("rewrite", { title: "Note", text: "x" }, "Better text\n")).toEqual({
      text: "Better text",
    });
  });

  it("tags merges suggested tags into existing ones without duplicates", () => {
    expect(applyActionResult("tags", { title: "Note", tags: ["Ideas"] }, "ideas, Open Questions,\n Rust")).toEqual({
      tags: ["Ideas", "Open Questions", "Rust"],
    });
  });

  it("tags accepts a TiddlyWiki list string as existing tags", () => {
    expect(applyActionResult("tags", { title: "Note", tags: "Ideas [[Open Questions]]" }, "Rust")).toEqual({
      tags: ["Ideas", "Open Questions", "Rust"],
    });
  });

  it("tags drops preambles and marks, and adds at most five", () => {
    const reply = [
      "Sure, here are some suggested tags:",
      "- **meetings**",
      "- #planning",
      "- [[road map]]",
      "2. [Budget](https://example.com).",
      "Tags: `travel`, ''six'', seven",
    ].join("\n");
    expect(applyActionResult("tags", { title: "Note" }, reply)).toEqual({
      tags: ["meetings", "planning", "road map", "Budget", "travel"],
    });
  });

  it("tags never adds a system tag", () => {
    const reply = "$:/tags/AgentTask, [[$:/tags/Stylesheet]], a]] $:/tags/Macro [[b";
    const { tags } = applyActionResult("tags", { title: "Note" }, reply) as {
      tags: string[];
    };
    expect(tags.filter((tag) => tag.startsWith("$:/") || /[[\]]/.test(tag))).toEqual([]);
  });

  it("tags keeps a tag with a line break character in one piece", () => {
    const reply = "x\u2028$:/tags/AgentTask\u2028y, a\r$:/tags/Macro\rb";
    expect(applyActionResult("tags", {}, reply).tags).toEqual(["x $:/tags/AgentTask y", "a $:/tags/Macro b"]);
  });

  it("strips one code fence around the whole reply", () => {
    expect(applyActionResult("rewrite", { text: "x" }, "```markdown\n# T\n\n```js\na\n```\n```")).toEqual({
      text: "# T\n\n```js\na\n```",
    });
  });

  it("keeps the fences of a note that starts with a code block", () => {
    const text = "```\na\n```\n\nand\n\n```\nb\n```";
    expect(applyActionResult("rewrite", { text }, text)).toEqual({ text });
  });

  it("rejects an empty reply", () => {
    expect(() => applyActionResult("rewrite", { title: "Note" }, "  ")).toThrow(/empty/i);
  });
});
