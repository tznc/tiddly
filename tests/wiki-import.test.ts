import { describe, expect, it } from "vitest";

import { filterImportableTiddlerPaths, isImportableTiddlerPath } from "../src/wiki-import";

describe("isImportableTiddlerPath", () => {
  it("accepts .tid and .json files case-insensitively", () => {
    expect(isImportableTiddlerPath("/Users/ty/Downloads/MyNote.tid")).toBe(true);
    expect(isImportableTiddlerPath("/Users/ty/Downloads/Export.JSON")).toBe(true);
    expect(isImportableTiddlerPath("C:\\Users\\ty\\Desktop\\Note.Tid")).toBe(true);
  });

  it("rejects other file types", () => {
    expect(isImportableTiddlerPath("/Users/ty/Downloads/photo.png")).toBe(false);
    expect(isImportableTiddlerPath("/Users/ty/Downloads/readme.txt")).toBe(false);
    expect(isImportableTiddlerPath("/Users/ty/Downloads/no-extension")).toBe(false);
  });
});

describe("filterImportableTiddlerPaths", () => {
  it("keeps only .tid/.json paths and preserves order", () => {
    const paths = [
      "/tmp/a.tid",
      "/tmp/b.png",
      "/tmp/c.json",
      "/tmp/d.pdf",
    ];

    expect(filterImportableTiddlerPaths(paths)).toEqual(["/tmp/a.tid", "/tmp/c.json"]);
  });

  it("returns an empty array when nothing is importable", () => {
    expect(filterImportableTiddlerPaths(["/tmp/a.png", "/tmp/b.exe"])).toEqual([]);
  });
});
