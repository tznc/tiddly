import { describe, expect, it } from "vitest";
import {
  EXCALIDRAW_TYPE,
  emptyScene,
  linkToTitle,
  newDrawingTitle,
  readScene,
  parseLibrary,
  resolveSource,
  searchableText,
  parseScene,
  serializeLibrary,
  serializeScene,
  titleToLink,
} from "./excalidraw-core";

const rect = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "rectangle", x: 0, y: 0, ...extra });

describe("scene load/save", () => {
  it("uses the registered Excalidraw MIME type", () => {
    expect(EXCALIDRAW_TYPE).toBe("application/vnd.excalidraw+json");
  });

  it("parses empty or invalid text as an empty scene", () => {
    expect(parseScene("")).toEqual(emptyScene());
    expect(parseScene("not json")).toEqual(emptyScene());
    expect(parseScene('{"elements":"nope"}')).toEqual(emptyScene());
  });

  it("parses a .excalidraw file written by another tool", () => {
    const text = JSON.stringify({
      type: "excalidraw",
      version: 2,
      source: "https://excalidraw.com",
      elements: [rect("a")],
      appState: { viewBackgroundColor: "#fff", gridSize: 20 },
    });
    const scene = parseScene(text);
    expect(scene.elements).toEqual([rect("a")]);
    expect(scene.appState).toEqual({ viewBackgroundColor: "#fff", gridSize: 20 });
    expect(scene.files).toEqual({});
  });

  it("serializes to the .excalidraw file format", () => {
    const parsed = JSON.parse(serializeScene({ elements: [rect("a")], appState: {}, files: {} }));
    expect(parsed).toMatchObject({ type: "excalidraw", version: 2, source: "tiddly", elements: [rect("a")] });
  });

  it("drops deleted elements and transient app state", () => {
    const text = serializeScene({
      elements: [rect("a"), rect("b", { isDeleted: true })],
      appState: {
        viewBackgroundColor: "#000",
        gridSize: null,
        zoom: { value: 2 },
        selectedElementIds: { a: true },
        theme: "dark",
      },
      files: {},
    });
    const parsed = JSON.parse(text);
    expect(parsed.elements.map((el: { id: string }) => el.id)).toEqual(["a"]);
    expect(parsed.appState).toEqual({ viewBackgroundColor: "#000", gridSize: null });
  });

  it("keeps whether the grid is on, and its step", () => {
    const appState = { gridSize: 20, gridStep: 10, gridModeEnabled: true };
    const on = serializeScene({ elements: [], appState, files: {} });
    expect(parseScene(on).appState).toEqual(appState);
    const off = serializeScene({ elements: [], appState: { gridModeEnabled: false }, files: {} }, on);
    expect(parseScene(off).appState).toEqual({ ...appState, gridModeEnabled: false });
  });

  it("keeps only embedded image files that a live element still uses", () => {
    const file = (id: string) => ({ id, mimeType: "image/png", dataURL: "data:image/png;base64,AA", created: 1 });
    const text = serializeScene({
      elements: [
        { id: "i1", type: "image", fileId: "f1" },
        { id: "i2", type: "image", fileId: "f2", isDeleted: true },
      ],
      appState: {},
      files: { f1: file("f1"), f2: file("f2"), f3: file("f3") },
    });
    expect(Object.keys(JSON.parse(text).files)).toEqual(["f1"]);
  });

  it("round-trips: serialize(parse(serialize(x))) is stable", () => {
    const once = serializeScene({ elements: [rect("a")], appState: { viewBackgroundColor: "#fff" }, files: {} });
    expect(serializeScene(parseScene(once))).toBe(once);
  });
});

describe("tiddler links", () => {
  it("reads #Title links as tiddler titles", () => {
    expect(linkToTitle("#My Note")).toBe("My Note");
    expect(linkToTitle("#My%20Note")).toBe("My Note");
    expect(linkToTitle("#$:/tags/Foo")).toBe("$:/tags/Foo");
  });

  it("reads the &quot; that Excalidraw stores for a double quote", () => {
    expect(linkToTitle("#Say &quot;hi&quot;")).toBe('Say "hi"');
    expect(linkToTitle("#a%26quot%3B")).toBe("a&quot;");
  });

  it("ignores external and empty links", () => {
    expect(linkToTitle("https://example.com/#x")).toBeNull();
    expect(linkToTitle("#")).toBeNull();
    expect(linkToTitle(null)).toBeNull();
    expect(linkToTitle("#bad%E0%A4%A")).toBe("bad%E0%A4%A");
  });

  it("writes a title as a #Title link", () => {
    expect(titleToLink("My Note")).toBe("#My Note");
    expect(linkToTitle(titleToLink("A % B"))).toBe("A % B");
  });
});

describe("drawing titles", () => {
  it("picks the first free Drawing title", () => {
    const taken = new Set(["Drawing", "Drawing 2"]);
    expect(newDrawingTitle((title) => taken.has(title))).toBe("Drawing 3");
    expect(newDrawingTitle(() => false)).toBe("Drawing");
  });
});

describe("library", () => {
  const item = { id: "l1", status: "unpublished", created: 1, elements: [rect("a")] };

  it("parses an .excalidrawlib file and empty text", () => {
    expect(parseLibrary("")).toEqual([]);
    expect(parseLibrary("{}")).toEqual([]);
    expect(parseLibrary(JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: [item] }))).toEqual([item]);
  });

  it("serializes items as an .excalidrawlib file", () => {
    expect(JSON.parse(serializeLibrary([item]))).toEqual({
      type: "excalidrawlib",
      version: 2,
      source: "tiddly",
      libraryItems: [item],
    });
  });
});

describe("resolveSource", () => {
  it("shows the drawing tiddler's live text when no text attribute is given", () => {
    expect(resolveSource(undefined, "live", undefined)).toEqual({ text: "live", follows: true });
  });

  it("follows the drawing tiddler once the parsed text matched it, so transclusions update after edits", () => {
    const first = resolveSource("v1", "v1", undefined);
    expect(first).toEqual({ text: "v1", follows: true });
    expect(resolveSource("v1", "v2", first.follows)).toEqual({ text: "v2", follows: true });
  });

  it("follows a deleted drawing again when it comes back", () => {
    const gone = resolveSource("old", null, true);
    expect(resolveSource("old", "new", gone.follows)).toEqual({ text: "new", follows: true });
  });

  it("shows the given text, read-only, when the current tiddler is not that drawing", () => {
    expect(resolveSource("other", null, undefined)).toEqual({ text: "other", follows: false });
    expect(resolveSource("other", "host drawing", undefined)).toEqual({ text: "other", follows: false });
  });
});

describe("searchableText", () => {
  const scene = JSON.stringify({
    elements: [
      { id: "r", type: "rectangle", strokeColor: "#1971c2", link: "#Sleep%20notes" },
      { id: "t", type: "text", text: "Hippo\ncampus", originalText: "Hippocampus" },
      { id: "f", type: "frame", name: "Memory" },
      { id: "d", type: "text", text: "gone", isDeleted: true },
    ],
    files: { f1: { dataURL: "data:image/png;base64,iVBORw0KGgo" } },
  });

  it("reads a drawing as its labels, frame names and linked tiddler titles", () => {
    expect(searchableText({ type: EXCALIDRAW_TYPE, text: scene })).toBe("Sleep notes\nHippocampus\nMemory");
  });

  it("leaves other tiddlers' text as it is", () => {
    expect(searchableText({ type: "text/x-markdown", text: "rectangle notes" })).toBe("rectangle notes");
    expect(searchableText({})).toBe("");
  });
});

describe("serializeScene over a stored drawing", () => {
  const stored = JSON.stringify({
    elements: [
      { id: "u", type: "hexagon" },
      { id: "r", type: "rectangle" },
    ],
    appState: { gridStep: 10, viewBackgroundColor: "#000000" },
    other: "kept",
  });

  it("keeps unknown keys and element types, and not the elements the user removed", () => {
    const scene = { elements: [], appState: { viewBackgroundColor: "#ffffff" }, files: {} };
    expect(JSON.parse(serializeScene(scene, stored))).toMatchObject({
      other: "kept",
      appState: { gridStep: 10, viewBackgroundColor: "#ffffff" },
      elements: [{ id: "u", type: "hexagon" }],
    });
  });
});

describe("broken files and files made elsewhere", () => {
  it("refuses to write over a file that cannot be read", () => {
    expect(() => serializeScene(emptyScene(), "<<<<<<< HEAD\n{}")).toThrow("cannot be read");
  });

  const good = rect("a");
  const full = JSON.stringify({ elements: [good] });
  const bad = [
    null,
    "rectangle",
    { id: "t", type: "text" },
    { id: "l", type: "line" },
    { id: "a", type: "arrow", points: [null, null] },
  ];

  it("tells an empty drawing from one that cannot be read", () => {
    expect(readScene(" \n")).toEqual(emptyScene());
    expect(readScene(`<<<<<<< HEAD\n${full}\n=======\n${full}\n>>>>>>> theirs\n`)).toBeNull();
    expect(readScene(full.slice(0, -3))).toBeNull();
    expect(readScene('{"elements":"nope"}')).toBeNull();
  });

  it("reads a file that starts with a byte order mark", () => {
    expect(readScene(`\uFEFF${full}`)?.elements).toEqual([good]);
  });

  it("skips bad elements and files and keeps the rest", () => {
    const file = { id: "f", dataURL: "data:image/png;base64,AA" };
    const scene = parseScene(JSON.stringify({ elements: [good, ...bad], files: { f: file, x: null, y: {} } }));
    expect(scene.elements).toEqual([good]);
    expect(scene.files).toEqual({ f: file });
  });

  it("drops a link or name that is not text, and keeps the element", () => {
    const scene = parseScene(JSON.stringify({ elements: [rect("a", { link: 42 }), rect("f", { name: 5 })] }));
    expect(scene.elements).toEqual([rect("a", { link: null }), rect("f", { name: null })]);
  });

  it("searches without throwing", () => {
    const text = JSON.stringify({ elements: [...bad, rect("n", { link: 42, name: "Memory" })] });
    expect(searchableText({ type: EXCALIDRAW_TYPE, text })).toBe("Memory");
    expect(linkToTitle(42 as unknown as string)).toBeNull();
  });

  it("skips bad library items and keeps them in the file", () => {
    const item = { id: "l1", elements: [good] };
    const broken = [null, { id: "l2" }, { id: "l3", elements: [null] }];
    const stored = JSON.stringify({ libraryItems: [item, ...broken] });
    expect(parseLibrary(stored)).toEqual([item]);
    expect(JSON.parse(serializeLibrary([item], stored)).libraryItems).toEqual([item, ...broken]);
  });
});
