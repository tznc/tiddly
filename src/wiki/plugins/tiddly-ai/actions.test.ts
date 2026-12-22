import { describe, expect, it } from "vitest";

import { applyActionResult, buildActionPrompt } from "./actions";

describe("buildActionPrompt", () => {
  it("includes the tiddler title and text for each action", () => {
    for (const id of ["summarize", "rewrite", "tags"] as const) {
      const prompt = buildActionPrompt(id, { title: "Note", text: "Body text" });
      expect(prompt).toContain('"Note"');
      expect(prompt).toContain("Body text");
    }
  });

  it("tells the tag action which tags already exist", () => {
    expect(buildActionPrompt("tags", { title: "Note", text: "x", tags: ["Ideas", "Open Questions"] })).toContain(
      "Ideas, Open Questions",
    );
  });
});

describe("applyActionResult", () => {
  it("summarize stores the reply in the summary field", () => {
    expect(applyActionResult("summarize", { title: "Note", text: "x" }, "  Short.  ")).toEqual({ summary: "Short." });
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

  it("rejects an empty reply", () => {
    expect(() => applyActionResult("rewrite", { title: "Note" }, "  ")).toThrow(/empty/i);
  });
});
