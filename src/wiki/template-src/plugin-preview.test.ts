import { describe, expect, it } from "vitest";
import { runPreview } from "./plugin-preview";

const setup = (open: string | null) => {
  const posted: unknown[] = [];
  const added: unknown[] = [];
  const win = {
    __TIDDLY_PREVIEW__: { id: 4, open, errors: ["boom"] },
    document: { body: { innerText: "Habits\nDrink water" } },
    getComputedStyle: () => ({ backgroundColor: "rgb(255, 255, 255)" }),
    parent: { postMessage: (message: unknown) => posted.push(message) },
  } as unknown as Window;
  const tw = {
    Tiddler: class {
      constructor(readonly fields: Record<string, unknown>) {}
    },
    wiki: { addTiddler: (tiddler: unknown) => added.push(tiddler) },
  };
  return { win, tw, posted, added };
};

/* The preview wiki opens the tiddler the agent asked for and posts a screenshot of it. */
describe("runPreview", () => {
  it("opens the tiddler, captures the page and posts the PNG with errors and text", async () => {
    const { win, tw, posted, added } = setup("Habits");
    await runPreview(
      win,
      tw,
      async () => "data:image/png;base64,AAAA",
      async () => undefined,
    );
    expect(added).toEqual([{ fields: { title: "$:/StoryList", list: ["Habits"] } }]);
    expect(posted).toEqual([
      { type: "tiddly:preview-result", id: 4, png: "AAAA", errors: ["boom"], text: "Habits\nDrink water" },
    ]);
  });

  it("still answers when the capture fails", async () => {
    const { win, tw, posted } = setup(null);
    await runPreview(
      win,
      tw,
      async () => {
        throw new Error("tainted canvas");
      },
      async () => undefined,
    );
    expect(posted).toEqual([
      expect.objectContaining({ png: null, errors: ["boom", "Screenshot failed: tainted canvas"] }),
    ]);
  });

  it("does nothing outside a preview wiki", async () => {
    const { tw, posted } = setup(null);
    await runPreview({ parent: { postMessage: () => posted.push(1) } } as unknown as Window, tw);
    expect(posted).toEqual([]);
  });
});
