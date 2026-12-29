// @vitest-environment node
import { createRequire } from "node:module";
import path from "node:path";
import { buildSync } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";

const { JSDOM } = createRequire(import.meta.url)("jsdom");
const code = buildSync({
  entryPoints: [path.join(__dirname, "index.ts")],
  bundle: true,
  format: "cjs",
  write: false,
  external: ["$:/core/modules/widgets/widget.js"],
}).outputFiles[0].text;

const openTrash = (
  notes: Record<string, { text: string; [field: string]: string }>,
  trashedAt: Record<string, string | undefined> = {},
  cards: Record<string, { title: string; text: string; [field: string]: string }[]> = {},
  live: string[] = [],
) => {
  const { window } = new JSDOM("<div id=root></div>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("CustomEvent", window.CustomEvent);
  vi.stubGlobal("document", window.document);
  const items = Object.fromEntries(
    Object.entries(notes).map(([title, fields]) => [
      title,
      {
        fields: { title, ...fields },
        trashedAt: title in trashedAt ? trashedAt[title] : "2026-01-01T00:00:00.000Z",
        cards: cards[title],
      },
    ]),
  );
  const tiddlers = new Map([["$:/TiddlyTrash", JSON.stringify({ version: 1, items })]]);
  const wiki = {
    getTiddler: (title: string) => (live.includes(title) ? { fields: { title } } : undefined),
    getTiddlerText: (title: string, fallback: string) => tiddlers.get(title) ?? fallback,
    getTiddlerList: () => [],
    filterTiddlers: () => [],
    addTiddler: (t: { title: string; text?: string }) => {
      if (t.text !== undefined) tiddlers.set(t.title, t.text);
    },
  };
  class Widget {
    domNodes: Node[] = [];
    wiki = wiki;
    initialise = () => {};
    computeAttributes = () => ({});
  }
  const exports: Record<string, new () => { render(parent: Element, next: null): void }> = {};
  new Function("exports", "require", "$tw", code)(exports, () => ({ widget: Widget }), {
    browser: true,
    utils: { each: () => {}, parseStringArray: () => null },
    config: { contentTypeInfo: { "image/png": { encoding: "base64" } } },
    Tiddler: class {
      constructor(...parts: object[]) {
        Object.assign(this, ...parts);
      }
    },
    rootWidget: { dispatchEvent: () => {} },
    Story: class {
      navigateTiddler = () => {};
    },
  });
  const root = window.document.getElementById("root");
  new exports["tiddly-trash-manager"]().render(root, null);
  const search = () => root.querySelector("input[type=search]");
  return {
    dates: () => [...root.querySelectorAll("tbody tr td:nth-child(3)")] as HTMLElement[],
    window,
    document: window.document,
    search,
    type: (value: string) => {
      search().value = value;
      search().dispatchEvent(new window.Event("input"));
    },
    rows: () => [...root.querySelectorAll("tbody tr td:nth-child(2)")].map((td: Element) => td.firstChild?.textContent),
    tick: (title: string) =>
      [...root.querySelectorAll("tbody tr")]
        .find((tr: Element) => tr.children[1].firstChild?.textContent === title)
        .querySelector("input")
        .click(),
    click: (name: string, nth = 0) => root.querySelectorAll(`button[aria-label="${name}"]`)[nth].click(),
    ticked: () =>
      [...root.querySelectorAll("tbody tr")]
        .filter((tr: Element) => tr.querySelector("input")?.checked)
        .map((tr: Element) => tr.children[1].firstChild?.textContent),
    text: () => root.textContent as string,
  };
};

const notes = (count: number) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`Note ${i}`, { text: "plain" }]));

describe("search in Trash", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("has no search field below 10 notes", () => {
    const { search, rows } = openTrash(notes(9));
    expect(rows()).toHaveLength(9);
    expect(search()?.hidden ?? true).toBe(true);
  });

  it("filters by title and text, and keeps the focus in the field", () => {
    const { document, search, type, rows, text } = openTrash({
      ...notes(8),
      "Apple pie": { text: "flour" },
      Shopping: { text: "Buy APPLES" },
      Photo: { text: "YXBwbGU=apple", type: "image/png" },
    });
    const field = search();
    expect(field.getAttribute("aria-label")).toBe("Search trash");
    field.focus();
    type("apple");
    expect(rows().sort()).toEqual(["Apple pie", "Shopping"]);
    type("no such note");
    expect(rows()).toEqual([]);
    expect(text()).toContain("No notes match");
    type("");
    expect(rows()).toHaveLength(11);
    expect(search()).toBe(field);
    expect(document.activeElement).toBe(field);
  });

  it("finds a tree by the words on its cards", () => {
    const { type, rows } = openTrash(
      notes(10),
      {},
      {
        "Note 4": [
          { title: "Chapter one", text: "A quiet HARBOUR" },
          { title: "Scan", text: "quay=", type: "image/png" },
        ],
      },
    );
    for (const query of ["harbour", "chapter one"]) {
      type(query);
      expect(rows()).toEqual(["Note 4"]);
    }
    type("quay");
    expect(rows()).toEqual([]);
  });

  it("acts only on the ticked rows that the search shows, and keeps the other ticks", () => {
    const { type, rows, tick, click, ticked } = openTrash(notes(12));
    tick("Note 2");
    tick("Note 10");
    tick("Note 11");
    type("Note 1");
    click("Restore 2 selected notes");
    type("");
    expect(rows()).toHaveLength(10);
    expect(rows()).toContain("Note 2");
    expect(rows()).not.toContain("Note 10");
    expect(rows()).not.toContain("Note 11");
    expect(ticked()).toEqual(["Note 2"]);
  });

  it("drops the search when fewer than 10 notes remain", () => {
    const { search, type, rows, click } = openTrash(notes(10));
    type("Note 3");
    click("Restore “Note 3”");
    expect(search().hidden).toBe(true);
    expect(rows()).toHaveLength(9);
  });
});

describe("Trashed column", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("shows words in local time, and the full date on hover", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 18, 0));
    const at = {
      today: new Date(2026, 11, 26, 16, 15).toISOString(),
      yesterday: new Date(2026, 11, 25, 15, 15).toISOString(),
      older: new Date(2025, 11, 24, 14, 15).toISOString(),
      broken: "tbd",
      missing: undefined,
    };
    const trash = openTrash(Object.fromEntries(Object.keys(at).map((title) => [title, { text: "" }])), at);
    const byTitle = Object.fromEntries(trash.rows().map((title, i) => [title, trash.dates()[i]]));
    const words = (title: string) => byTitle[title].textContent?.replace(/\s/g, " ");
    expect(words("today")).toBe("Today, 4:15 PM");
    expect(words("yesterday")).toBe("Yesterday, 3:15 PM");
    expect(words("older")).toBe("Dec 24, 2025, 2:15 PM");
    expect(words("broken")).toBe("tbd");
    expect(words("missing")).toBe("");
    const time = byTitle.today.querySelector("time");
    expect(time?.getAttribute("datetime")).toBe(at.today);
    expect(time?.title.replace(/\s/g, " ")).toBe("Saturday, December 26, 2026 at 4:15 PM");
  });
});

describe("two trashed notes with one title", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("calls the second one by its own name, and says when it was deleted before it goes", () => {
    const { document, window, rows, click, text } = openTrash(
      { Plan: { text: "one" }, "Plan (from trash)": { title: "Plan", text: "two" } },
      {
        Plan: new Date(2025, 4, 18, 16, 40).toISOString(),
        "Plan (from trash)": new Date(2025, 4, 20, 9, 5).toISOString(),
      },
    );
    expect(rows()).toEqual(["Plan", "Plan"]);
    expect(text()).not.toContain("from trash");
    expect(document.querySelectorAll('[aria-label*="from trash"]')).toHaveLength(0);

    let request: { title: string; text: string } | undefined;
    window.addEventListener("tiddly:confirm", (event: CustomEvent) => {
      event.preventDefault();
      request = event.detail.request;
    });
    const times = [...document.querySelectorAll("tbody td:nth-child(3)")].map((td) =>
      td.textContent?.replace(/\s/g, " "),
    );
    expect(times).toEqual(["May 20, 2025, 9:05 AM", "May 18, 2025, 4:40 PM"]);
    click("Delete “Plan” forever", 1);
    expect(request?.title).toBe("Delete “Plan” forever?");
    expect(request?.text.replace(/\s/g, " ")).toMatch(`Deleted ${times[1]}. You cannot restore notes that are deleted`);
  });
});

describe("tree cards in Trash", () => {
  afterEach(() => vi.unstubAllGlobals());

  const TREE = { text: "", tags: "$:/tags/TreeRoot" };
  const card = (title: string, text = "", more = {}) => ({ title, text, "tree-root": "Trip", ...more });
  const preview = (trash: ReturnType<typeof openTrash>, title: string) =>
    [...trash.document.querySelectorAll("tbody td:nth-child(2)")]
      .find((td) => td.firstChild?.textContent === title)
      ?.querySelector(".tiddly-trash-preview")?.textContent;
  const listen = (trash: ReturnType<typeof openTrash>) => {
    const asked: string[] = [];
    const notices: { text: string; action: { label: string; run: () => void } }[] = [];
    trash.window.addEventListener("tiddly:confirm", (event: CustomEvent) => {
      event.preventDefault();
      asked.push(event.detail.request.text);
    });
    trash.window.addEventListener("tiddly:notice", (event: CustomEvent) => notices.push(event.detail));
    return { asked, notices };
  };

  it("says which tree a card was in, and how many cards went with it, without their drafts", () => {
    const trash = openTrash(
      { "Trip/Card 2": card("Trip/Card 2", "Pack bags"), Thesis: TREE, Plain: { text: "words" } },
      {},
      {
        "Trip/Card 2": [card("Trip/Card 3"), card("Draft of 'Trip/Card 3'", "", { "draft.of": "Trip/Card 3" })],
        Thesis: [card("a"), card("b")],
      },
    );
    expect(preview(trash, "Trip/Card 2")).toBe("in Trip · + 1 card · Pack bags");
    expect(preview(trash, "Thesis")).toBe("+ 2 cards");
    expect(preview(trash, "Plain")).toBe("words");
  });

  it("counts the cards that a permanent deletion takes along", () => {
    const trash = openTrash(
      { Trip: TREE, Plan: TREE, Plain: { text: "" } },
      {},
      { Trip: [card("a")], Plan: [card("b")] },
    );
    const { asked } = listen(trash);
    trash.click("Delete “Trip” forever");
    expect(asked.pop()).toContain("This also deletes 1 card.");
    trash.click("Delete “Plain” forever");
    expect(asked.pop()).not.toContain("also deletes");
    for (const title of ["Trip", "Plan", "Plain"]) trash.tick(title);
    trash.click("Delete 3 selected notes forever");
    expect(asked.pop()).toContain("This also deletes 2 cards.");
  });

  it("offers the tree when a card comes back without it", () => {
    const trash = openTrash({ "Trip/Card 2": card("Trip/Card 2"), Trip: TREE });
    const { notices } = listen(trash);
    trash.click("Restore “Trip/Card 2”");
    expect(notices[0].text).toBe("Restored “Trip/Card 2”. Its tree “Trip” is still in Trash.");
    expect(notices[0].action.label).toBe("Restore tree");
    notices[0].action.run();
    expect(notices[1]).toMatchObject({ text: "Restored “Trip”", action: { label: "Open" } });
  });

  it.each([
    ["the tree is live", { Trip: TREE }, ["Trip"]],
    ["the tree is gone", {}, []],
    ["the note in Trash is no tree", { Trip: { text: "" } }, []],
  ])("only says that the card is back when %s", (_when, tree, live) => {
    const trash = openTrash({ "Trip/Card 2": card("Trip/Card 2"), ...tree }, {}, {}, live);
    const { notices } = listen(trash);
    trash.click("Restore “Trip/Card 2”");
    expect(notices[0]).toMatchObject({ text: "Restored “Trip/Card 2”", action: { label: "Open" } });
  });
});
