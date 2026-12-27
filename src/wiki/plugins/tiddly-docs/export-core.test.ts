import { describe, expect, it } from "vitest";

import { defaultTargets, exportsFolder, failuresFirst, runSummary, targetLabel, toggleTarget } from "./export-core";

const available = ["pdf", "docx", "html", "latex", "markdown"];

describe("defaultTargets", () => {
  it("uses the doc-targets field, keeping only known targets", () => {
    expect(defaultTargets({ "doc-targets": "docx nope latex" }, available)).toEqual(["docx", "latex"]);
  });

  it("falls back to pdf", () => {
    expect(defaultTargets({}, available)).toEqual(["pdf"]);
    expect(defaultTargets({ "doc-targets": "nope" }, available)).toEqual(["pdf"]);
    expect(defaultTargets({}, ["html"])).toEqual([]);
  });
});

describe("exportsFolder", () => {
  it("is the exports folder inside the wiki folder, keeping the path separator", () => {
    expect(exportsFolder("/wikis/notes")).toBe("/wikis/notes/exports");
    expect(exportsFolder("/wikis/notes/")).toBe("/wikis/notes/exports");
    expect(exportsFolder("C:\\Wikis\\Notes")).toBe("C:\\Wikis\\Notes\\exports");
  });
});

describe("toggleTarget", () => {
  it("adds or removes a target, keeping the available order", () => {
    expect(toggleTarget(["pdf"], "html", available)).toEqual(["pdf", "html"]);
    expect(toggleTarget(["html", "pdf"], "docx", available)).toEqual(["pdf", "docx", "html"]);
    expect(toggleTarget(["pdf", "html"], "pdf", available)).toEqual(["html"]);
  });
});

describe("targetLabel", () => {
  it("names each target for people", () => {
    expect(targetLabel("pdf")).toBe("PDF");
    expect(targetLabel("latex")).toBe("LaTeX");
    expect(targetLabel("something")).toBe("something");
  });
});

describe("runSummary", () => {
  const saved = { error: null };
  const failed = { error: "no" };

  it("counts the files that are missing, however many errors stand for them", () => {
    expect(runSummary([saved, saved], 2)).toBe("2 files saved");
    expect(runSummary([saved, failed], 2)).toBe("1 file saved, 1 not saved");
    expect(runSummary([failed], 3)).toBe("0 files saved, 3 not saved");
  });
});

describe("failuresFirst", () => {
  it("moves the errors to the top and keeps each group's order", () => {
    const results = [
      { id: 1, error: null },
      { id: 2, error: "a" },
      { id: 3, error: null },
      { id: 4, error: "b" },
    ];
    expect(failuresFirst(results).map((r) => r.id)).toEqual([2, 4, 1, 3]);
  });
});
