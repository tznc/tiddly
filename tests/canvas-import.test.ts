import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = new Map<string, Record<string, string>>();

vi.mock("../src/lib/api", () => ({
  readCanvasFile: vi.fn(),
  twGetTiddler: vi.fn(async (title: string) => {
    const fields = disk.get(title);
    if (!fields) throw new Error(`missing ${title}`);
    return fields;
  }),
  twPutTiddler: vi.fn(async (title: string, fields: Record<string, string>) => {
    disk.set(title, fields);
  }),
}));

import { importCanvasFile, isCanvasPath } from "../src/canvas-import";
import { readCanvasFile } from "../src/lib/api";
import { readCanvasLinks } from "../src/wiki/plugins/tiddly-canvas/canvas-core";

const canvasSource = JSON.stringify({
  nodes: [
    { id: "a", type: "file", file: "Notes/A.md", x: 0, y: 0 },
    { id: "b", type: "file", file: "B.md", x: 300, y: 0 },
  ],
  edges: [{ id: "e", fromNode: "a", toNode: "b" }],
});

beforeEach(() => {
  disk.clear();
  vi.mocked(readCanvasFile).mockResolvedValue(canvasSource);
});

describe("importCanvasFile", () => {
  it("writes the canvas named after the file, and links into existing notes", async () => {
    disk.set("A", { title: "A", text: "Body of A.", tags: "Idea" });
    const { titles } = await importCanvasFile("/vault/Thesis map.canvas");
    expect(titles).toEqual(["Thesis map", "A"]);
    expect(disk.get("Thesis map")).toMatchObject({ tags: "$:/tags/Canvas", type: "application/json" });
    expect(disk.get("A")?.tags).toBe("Idea");
    expect(readCanvasLinks(disk.get("A")?.text ?? "", "Thesis map")).toEqual(["B"]);
  });

  it("leaves an existing PDF as it is when an edge starts at it", async () => {
    disk.set("A", { title: "A", text: "JVBERi0=", type: "application/pdf" });
    await importCanvasFile("/vault/Thesis map.canvas");
    expect(disk.get("A")?.text).toBe("JVBERi0=");
  });

  it("does not overwrite an existing tiddler with the canvas", async () => {
    disk.set("Thesis map", { title: "Thesis map", text: "My note" });
    const { titles } = await importCanvasFile("/vault/Thesis map.canvas");
    expect(titles[0]).toBe("Thesis map (2)");
    expect(disk.get("Thesis map")?.text).toBe("My note");
  });

  it("trims the canvas name and cuts it at a line break", async () => {
    const { titles } = await importCanvasFile("/vault/ Map \ntags: x.canvas");
    expect(titles[0]).toBe("Map");
  });

  it("names a canvas Untitled when the file name is only white space", async () => {
    const { titles } = await importCanvasFile("/vault/ .canvas");
    expect(titles[0]).toBe("Untitled");
  });
});

describe("isCanvasPath", () => {
  it("matches .canvas files only", () => {
    expect(isCanvasPath("/vault/Map.CANVAS")).toBe(true);
    expect(isCanvasPath("/vault/Map.json")).toBe(false);
  });
});
