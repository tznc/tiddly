import { describe, expect, it } from "vitest";

import {
  defaultTargets,
  exportsFolder,
  targetLabel,
  toggleTarget,
} from "./export-core";

const available = ["pdf", "docx", "html", "latex", "markdown"];

describe("defaultTargets", () => {
  it("uses the doc-targets field, keeping only known targets", () => {
    expect(
      defaultTargets({ "doc-targets": "docx nope latex" }, available),
    ).toEqual(["docx", "latex"]);
  });

  it("falls back to pdf", () => {
    expect(defaultTargets({}, available)).toEqual(["pdf"]);
    expect(defaultTargets({ "doc-targets": "nope" }, available)).toEqual([
      "pdf",
    ]);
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
    expect(toggleTarget(["html", "pdf"], "docx", available)).toEqual([
      "pdf",
      "docx",
      "html",
    ]);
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
