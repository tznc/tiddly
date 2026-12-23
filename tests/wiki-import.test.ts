import { describe, expect, it } from "vitest";

import {
  basenameForDisplay,
  filterImportableTiddlerPaths,
  importedPluginTitles,
  isImportableTiddlerPath,
} from "../src/wiki-import";

describe("isImportableTiddlerPath", () => {
  it("accepts .tid and .json files case-insensitively", () => {
    expect(isImportableTiddlerPath("/Users/ty/Downloads/MyNote.tid")).toBe(true);
    expect(isImportableTiddlerPath("/Users/ty/Downloads/Export.JSON")).toBe(true);
    expect(isImportableTiddlerPath("C:\\Users\\ty\\Desktop\\Note.Tid")).toBe(true);
  });

  it("accepts Obsidian canvases", () => {
    expect(isImportableTiddlerPath("/Users/ty/Vault/Thesis map.canvas")).toBe(true);
  });

  it("accepts Anki packages", () => {
    expect(isImportableTiddlerPath("/Users/ty/Downloads/Spanish.apkg")).toBe(true);
  });

  it("accepts Markdown files", () => {
    expect(isImportableTiddlerPath("/Users/ty/Notes/Plan.MD")).toBe(true);
  });

  it("accepts PDFs", () => {
    expect(isImportableTiddlerPath("/Users/ty/Downloads/Paper.PDF")).toBe(true);
  });

  it("rejects other file types", () => {
    expect(isImportableTiddlerPath("/Users/ty/Downloads/photo.png")).toBe(false);
    expect(isImportableTiddlerPath("/Users/ty/Downloads/readme.txt")).toBe(false);
    expect(isImportableTiddlerPath("/Users/ty/Downloads/no-extension")).toBe(false);
  });
});

describe("filterImportableTiddlerPaths", () => {
  it("keeps only .tid/.json paths and preserves order", () => {
    const paths = ["/tmp/a.tid", "/tmp/b.png", "/tmp/c.json", "/tmp/d.exe"];

    expect(filterImportableTiddlerPaths(paths)).toEqual(["/tmp/a.tid", "/tmp/c.json"]);
  });

  it("returns an empty array when nothing is importable", () => {
    expect(filterImportableTiddlerPaths(["/tmp/a.png", "/tmp/b.exe"])).toEqual([]);
  });
});

describe("basenameForDisplay", () => {
  it("returns the last segment for POSIX and Windows paths", () => {
    expect(basenameForDisplay("/Users/ty/Downloads/MyNote.tid")).toBe("MyNote.tid");
    expect(basenameForDisplay("C:\\Users\\ty\\Desktop\\Note.tid")).toBe("Note.tid");
  });

  it("returns the input unchanged when there is no separator", () => {
    expect(basenameForDisplay("MyNote.tid")).toBe("MyNote.tid");
  });
});

describe("importedPluginTitles", () => {
  it("picks the plugin packs out of imported titles", () => {
    expect(
      importedPluginTitles([
        "Note",
        "$:/plugins/user/habits",
        "$:/plugins/acme/kanban/readme",
        "$:/plugins/acme/kanban",
        "$:/themes/acme/dusk",
        "$:/languages/fr-FR",
        "$:/languages/fr-FR/icon",
      ]),
    ).toEqual(["$:/plugins/user/habits", "$:/plugins/acme/kanban", "$:/themes/acme/dusk", "$:/languages/fr-FR"]);
  });
});
