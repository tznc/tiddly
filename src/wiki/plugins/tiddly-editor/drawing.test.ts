import { Editor as TiptapEditor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { EXCALIDRAW_TYPE, parseScene } from "../tiddly-excalidraw/excalidraw-core";
import { SLASH_ITEMS } from "./Editor";
import { createDrawingTiddler, drawingsAvailable, hideDrawingWhenUnavailable } from "./drawing";

type Fields = Record<string, unknown>;

const fakeTw = (titles: string[] = [], parsers: Record<string, unknown> = { [EXCALIDRAW_TYPE]: class {} }) => {
  const store = new Map<string, Fields>(titles.map((title) => [title, { title }]));
  return {
    store,
    Wiki: { parsers },
    Tiddler: class {
      fields: Fields;
      constructor(...parts: Fields[]) {
        this.fields = Object.assign({}, ...parts);
      }
    },
    wiki: {
      tiddlerExists: (title: string) => store.has(title),
      getTiddler: (title: string) => (store.has(title) ? { fields: store.get(title)! } : undefined),
      addTiddler: (tiddler: { fields: Fields }) => store.set(String(tiddler.fields.title), tiddler.fields),
    },
  };
};

const g = globalThis as unknown as { $tw?: ReturnType<typeof fakeTw> };
afterEach(() => {
  delete g.$tw;
});

describe("createDrawingTiddler", () => {
  it("creates an empty drawing tiddler under the first free title", () => {
    const tw = fakeTw(["Drawing"]);
    expect(createDrawingTiddler(tw)).toBe("Drawing 2");
    const fields = tw.store.get("Drawing 2")!;
    expect(fields.type).toBe(EXCALIDRAW_TYPE);
    expect(parseScene(String(fields.text)).elements).toEqual([]);
  });
});

describe("drawingsAvailable", () => {
  it("is true only while the drawings plugin registers its parser", () => {
    expect(drawingsAvailable(fakeTw())).toBe(true);
    expect(drawingsAvailable(fakeTw([], {}))).toBe(false);
  });
});

describe("Drawing slash command", () => {
  it("creates a drawing and inserts its transclusion", () => {
    g.$tw = fakeTw();
    const item = SLASH_ITEMS.find((entry) => entry.id === "drawing");
    expect(item?.title).toBe("Drawing");
    const editor = new TiptapEditor({ extensions: [StarterKit], content: "<p>/draw</p>" });
    item!.run(editor, { from: 1, to: 6 });
    expect(editor.getText()).toBe("{{Drawing}}");
    expect(g.$tw.store.get("Drawing")?.type).toBe(EXCALIDRAW_TYPE);
    editor.destroy();
  });
});

describe("hideDrawingWhenUnavailable", () => {
  const items = [{ id: "table" }, { id: "drawing" }];
  it("drops the drawing command while the drawings plugin is disabled", () => {
    expect(hideDrawingWhenUnavailable(items, fakeTw([], {})).map((item) => item.id)).toEqual(["table"]);
    expect(hideDrawingWhenUnavailable(items, fakeTw()).map((item) => item.id)).toEqual(["table", "drawing"]);
  });
});

describe("Drawing slash command with embed nodes", () => {
  it("inserts a live embed node in Markdown tiddlers instead of {{…}} text", async () => {
    const { EmbedBlockSchema } = await import("./markdown-embed");
    g.$tw = fakeTw();
    const editor = new TiptapEditor({ extensions: [StarterKit, EmbedBlockSchema], content: "<p>/draw</p>" });
    SLASH_ITEMS.find((entry) => entry.id === "drawing")!.run(editor, { from: 1, to: 6 });
    expect(editor.getJSON().content?.find((node) => node.type === "embedBlock")?.attrs).toEqual({
      title: "Drawing",
      syntax: "curly",
    });
    editor.destroy();
  });
});
