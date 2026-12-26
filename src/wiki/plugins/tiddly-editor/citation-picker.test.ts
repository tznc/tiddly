import { Editor as TiptapEditor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "tiptap-markdown";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  citationText,
  createCitationExtension,
  insertCitation,
  itemLabel,
  keepCitations,
  openCitationSettings,
  rankItems,
} from "./citation-picker";
import { OPEN_SETTINGS_EVENT } from "../tiddly-cite/config";
import { createSlashExtension } from "./Editor";
import { parseWikitextToDoc } from "./wikitext/parseWikitext";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";
import { wikitextExtensions } from "./wikitext/extensions";

const smith = {
  id: "smith2024",
  title: "Spaced Repetition at Scale",
  author: [{ family: "Smith", given: "Jane" }, { family: "Müller" }],
  issued: { "date-parts": [[2024]] },
};
const lee = {
  id: "lee2020",
  title: "Writing with Sources",
  author: [{ family: "Lee" }],
  issued: { "date-parts": [[2020]] },
};

describe("citation picker helpers", () => {
  it("writes Pandoc citation text", () => {
    expect(citationText(["smith2024"])).toBe("[@smith2024]");
    expect(citationText(["a", "b"])).toBe("[@a; @b]");
  });

  it("labels an item by authors, year and title", () => {
    expect(itemLabel(smith)).toBe("Smith, Müller 2024 · Spaced Repetition at Scale");
    expect(itemLabel({ id: "x" })).toBe("x");
  });

  it("ranks items whose key, authors, year or title match every word", () => {
    expect(rankItems([lee, smith], "smith 2024").map((item) => item.id)).toEqual(["smith2024"]);
    expect(rankItems([lee, smith], "writ").map((item) => item.id)).toEqual(["lee2020"]);
    expect(rankItems([lee, smith], "lee").map((item) => item.id)).toEqual(["lee2020"]);
    expect(rankItems([smith, lee], "").map((item) => item.id)).toEqual(["smith2024", "lee2020"]);
  });
});

describe("insertCitation", () => {
  it("replaces the typed [@query with a citation that survives wikitext saving", () => {
    const editor = new TiptapEditor({
      extensions: [StarterKit, ...wikitextExtensions("Note")],
      content: parseWikitextToDoc("See [@spa") as never,
    });
    const end = editor.state.doc.content.size - 1;
    insertCitation(editor, { from: end - "[@spa".length, to: end }, "[@smith2024]");
    expect(serializeDocToWikitext(editor.getJSON() as never)).toBe("See [@smith2024]");
    editor.destroy();
  });

  it("survives Markdown saving", () => {
    const editor = new TiptapEditor({
      extensions: [StarterKit, Markdown],
      content: "See [@spa",
    });
    const end = editor.state.doc.content.size - 1;
    insertCitation(editor, { from: end - "[@spa".length, to: end }, "[@smith2024; @lee2020]");
    const markdown = (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
    expect(keepCitations(markdown)).toBe("See [@smith2024; @lee2020]");
    editor.destroy();
  });
});

describe("keepCitations", () => {
  it("undoes Markdown escaping inside Pandoc citations only", () => {
    expect(keepCitations(String.raw`A \[@smith_2024, p. 3\] and \[-@lee2020\]. Not \[a link\] or \*x\*.`)).toBe(
      String.raw`A [@smith_2024, p. 3] and [-@lee2020]. Not \[a link\] or \*x\*.`,
    );
  });
});

describe("a citation before a colon", () => {
  const save = (html: string) => {
    const editor = new TiptapEditor({
      extensions: [StarterKit, Markdown],
      content: html,
    });
    const storage = editor.storage as unknown as {
      markdown: { getMarkdown(): string };
    };
    const saved = keepCitations(storage.markdown.getMarkdown());
    editor.destroy();
    return saved;
  };
  const reload = (markdown: string) => {
    const editor = new TiptapEditor({
      extensions: [StarterKit, Markdown],
      content: markdown,
    });
    const text = editor.getText();
    editor.destroy();
    return text;
  };

  it.each([
    ["<p>[@moe]: essential</p>", "[@moe]\\: essential"],
    ["<blockquote><p>[@moe]: essential</p></blockquote>", "> [@moe]\\: essential"],
    ["<ul><li><p>[-@moe; @lee]: essential</p></li></ul>", "- [-@moe; @lee]\\: essential"],
    ["<p>As [@moe]: essential</p>", "As [@moe]: essential"],
  ])("stays text in saved Markdown: %s", (html, saved) => {
    expect(save(html)).toBe(saved);
    expect(reload(saved)).toContain("]: essential");
    expect(save(`<p>Reading list</p>${html}`)).toBe(`Reading list\n\n${saved}`);
  });

  it("leaves code as it is", () => {
    expect(save("<pre><code>[@moe]: essential</code></pre>")).toContain("\n[@moe]: essential\n");
  });
});

describe("createCitationExtension", () => {
  it("lives next to the slash menu in one editor", () => {
    const editor = new TiptapEditor({
      extensions: [StarterKit, createSlashExtension(), createCitationExtension()],
      content: "x",
    });
    expect(editor.isDestroyed).toBe(false);
    editor.destroy();
  });
});

describe("citation picker menu", () => {
  type Host = { __TW_TAURI_BRIDGE__?: unknown };
  let editor: TiptapEditor;
  let pick: (reply: string) => void;

  beforeEach(() => {
    Element.prototype.scrollIntoView = () => {};
    (window as unknown as Host).__TW_TAURI_BRIDGE__ = {
      cite_library: async () => [lee, smith],
      cite_sources: async () => [{ path: "zotero" }],
      zotero_cayw: () => new Promise<string>((resolve) => (pick = resolve)),
    };
  });
  afterEach(() => {
    editor.destroy();
    delete (window as unknown as Host).__TW_TAURI_BRIDGE__;
  });

  const open = (text: string) => {
    editor = new TiptapEditor({
      element: document.body.appendChild(document.createElement("div")),
      extensions: [StarterKit, createCitationExtension()],
      content: `<p>${text}</p>`,
    });
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const caretAfter = async (text: string) => {
    editor.commands.setTextSelection(1 + editor.getText().indexOf(text) + text.length);
    await settle();
  };
  const type = async (text: string) => {
    for (const char of text) editor.view.dispatch(editor.state.tr.insertText(char));
    await settle();
  };
  const enter = async () => {
    editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle();
  };
  const menu = () => document.querySelector(".tiddly-citation-picker");
  const click = (label: string) => {
    const row = [...menu()!.querySelectorAll("button")].find((button) => button.textContent!.startsWith(label))!;
    row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  };

  const press = async (key: string) => {
    editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    await settle();
  };
  const rows = () => [...menu()!.querySelectorAll("button")].map((button) => button.textContent);
  const bridge = (replies: object) => Object.assign((window as unknown as Host).__TW_TAURI_BRIDGE__ as object, replies);
  const search = async (query: string) => {
    open("As");
    await caretAfter("As");
    await type(` [@${query}`);
  };

  it("lets Enter make a new line when nothing matches", async () => {
    const add = vi.fn(async () => {});
    bridge({ cite_sources: async () => [], cite_add_source: add });
    await search("todo");
    await press("Enter");
    expect(add).not.toHaveBeenCalled();
    expect(editor.state.doc.childCount).toBe(2);
  });

  it.each([
    ["ArrowDown", "enables Zotero", 1, 0],
    ["ArrowUp", "opens the settings", 0, 1],
  ])("runs an action chosen with %s when nothing matches: %s", async (key, _what, added, opened) => {
    const add = vi.fn(async () => {});
    const settings = vi.fn();
    window.addEventListener(OPEN_SETTINGS_EVENT, settings);
    bridge({ cite_sources: async () => [], cite_add_source: add });
    await search("todo");
    await press(key);
    await press("Enter");
    window.removeEventListener(OPEN_SETTINGS_EVENT, settings);
    expect(add).toHaveBeenCalledTimes(added);
    expect(settings).toHaveBeenCalledTimes(opened);
  });

  it("offers library sources next to Zotero's, the library copy of a shared key first", async () => {
    const zed = { id: "zed2021", title: "A history of blacksmiths" };
    bridge({ zotero_search: async () => [{ id: "smith2024", title: "Zotero copy" }, zed] });
    await search("smith");
    expect(rows().slice(0, -2)).toEqual([
      expect.stringContaining("Spaced Repetition"),
      expect.stringContaining("blacksmiths"),
    ]);
    await press("Enter");
    expect(editor.getText()).toBe("As [@smith2024]");
  });

  it("lists an exact key from Zotero before longer keys of the library", async () => {
    bridge({
      cite_library: async () => [{ id: "lee2020a" }],
      zotero_search: async () => [{ id: "lee2020b" }, { id: "lee2020" }],
    });
    await search("Lee2020");
    expect(rows().slice(0, -2)).toEqual(["lee2020@lee2020", "lee2020a@lee2020a", "lee2020b@lee2020b"]);
    await press("Enter");
    expect(editor.getText()).toBe("As [@lee2020]");
  });

  it("does not leave an exact Zotero key out of a full menu", async () => {
    const many = (prefix: string) => Array.from({ length: 20 }, (_, i) => ({ id: `${prefix}${i}` }));
    bridge({ cite_library: async () => many("lee-a"), zotero_search: async () => [...many("lee-b"), { id: "lee" }] });
    await search("lee");
    expect(rows()[0]).toBe("lee@lee");
    expect(rows().filter((row) => row!.includes("@lee-a"))).toHaveLength(6);
    expect(rows().filter((row) => row!.includes("@lee-b"))).toHaveLength(5);
  });

  it("keeps room for Zotero hits when the library alone fills the menu", async () => {
    const many = (prefix: string) => Array.from({ length: 20 }, (_, i) => ({ id: `${prefix}${i}` }));
    bridge({ cite_library: async () => many("file"), zotero_search: async () => many("zot") });
    await search("");
    expect(rows().filter((row) => row!.includes("@file"))).toHaveLength(6);
    expect(rows().filter((row) => row!.includes("@zot"))).toHaveLength(6);
  });

  it("shortens a long author list but still finds a later author", async () => {
    const author = ["Adams", "Baker", "Zhou"].map((family) => ({ family }));
    bridge({ cite_library: async () => [{ id: "atlas", title: "Collision data", author }] });
    await search("zhou");
    expect(rows()[0]).toBe("Adams et al. · Collision data@atlas");
  });

  it("tells twins apart by key and journal", async () => {
    const twin = (id: string, journal?: string) => ({ ...lee, id, "container-title": journal });
    bridge({ cite_library: async () => [twin("lee2020a", "Preprints"), twin("lee2020b")] });
    await search("lee");
    expect(rows()[0]).toBe("Lee 2020 · Writing with Sources@lee2020a · Preprints");
    expect(rows()[1]).toBe("Lee 2020 · Writing with Sources@lee2020b");
  });

  it("scrolls the sources only, so the actions stay in view", async () => {
    await search("");
    const [first, , pickRow, settings] = menu()!.querySelectorAll("button");
    expect(first.parentElement!.className).toContain("overflow-y-auto");
    expect(pickRow.parentElement).toBe(menu());
    expect(settings.parentElement).toBe(menu());
  });

  it("scrolls to the selected source once the menu is complete", async () => {
    await search("");
    const complete = rows().length;
    const calls: [string | null, number][] = [];
    Element.prototype.scrollIntoView = function () {
      calls.push([this.textContent, rows().length]);
    };
    await press("ArrowDown");
    expect(calls).toEqual([[rows()[1], complete]]);
  });

  it("stays closed while the cursor moves through a finished citation", async () => {
    open("First [@lee2020, p. 12] and [@lee2020] end.");
    for (const spot of ["[@", "[@lee", "[@lee2020", "p. 1", "and [@lee2020"]) {
      await caretAfter(spot);
      expect(menu(), spot).toBeNull();
    }
  });

  it.each(["word", "As.", "(", "See,"])("opens when [@ follows %s", async (before) => {
    open(before);
    await caretAfter(before);
    await type("[@smi");
    await enter();
    expect(editor.getText()).toBe(`${before}[@smith2024]`);
  });

  it.each(["[@lee2020] and word", "One [@lee2020]. Two.", "One [@lee2020] (", "[see @lee2020, p. 3].", "[@lee2020]"])(
    "opens when [@ follows %s, after an earlier citation",
    async (before) => {
      open(before);
      await caretAfter(before);
      await type("[@smi");
      await enter();
      expect(editor.getText()).toBe(`${before}[@smith2024]`);
    },
  );

  it("stays closed in a [[@name]] link", async () => {
    open("See");
    await caretAfter("See");
    await type(" [[@john");
    expect(menu()).toBeNull();
  });

  it("stays closed in code", async () => {
    editor = new TiptapEditor({
      element: document.body.appendChild(document.createElement("div")),
      extensions: [StarterKit, createCitationExtension()],
      content: "<pre><code>a</code></pre><p><code>b</code></p>",
    });
    for (const spot of ["a", "b"]) {
      await caretAfter(spot);
      await type("[@");
      expect(menu(), spot).toBeNull();
    }
  });

  describe("while a search is running", () => {
    let answer: ((items: unknown[]) => void)[];

    beforeEach(() => {
      answer = [];
      Object.assign((window as unknown as Host).__TW_TAURI_BRIDGE__ as object, {
        zotero_search: () => new Promise((resolve) => answer.push(resolve)),
      });
    });

    const reply = async (index: number, items: unknown[]) => {
      answer[index](items);
      await settle();
    };

    it("does not insert a source from the old results on Enter", async () => {
      open("As");
      await caretAfter("As");
      await type(" [@");
      await reply(0, [smith, lee]);
      await type("lee");
      expect(menu()?.textContent).toContain("Searching…");
      await enter();
      expect(editor.getText()).toBe("As [@lee");
      await reply(answer.length - 1, [lee]);
      expect(menu()?.textContent).not.toContain("Searching…");
      await enter();
      expect(editor.getText()).toBe("As [@lee2020]");
    });

    it("replaces the whole query when an old row is clicked", async () => {
      open("As");
      await caretAfter("As");
      await type(" [@");
      await reply(0, [smith, lee]);
      await type("lee");
      click(itemLabel(lee));
      expect(editor.getText()).toBe("As [@lee2020]");
    });

    it("keeps waiting when an older search answers first", async () => {
      open("As");
      await caretAfter("As");
      await type(" [@");
      editor.view.dispatch(editor.state.tr.insertText("l"));
      await settle();
      await reply(0, [smith, lee]);
      expect(menu()?.textContent).toContain("Searching…");
      await enter();
      expect(editor.getText()).toBe("As [@l");
      await reply(1, [lee]);
      expect(menu()?.textContent).toContain("Writing with Sources");
    });
  });

  describe("when Zotero cannot help", () => {
    const down = "Zotero is not running (nothing at http://127.0.0.1:23119)";
    const friendly = "Zotero is not open. Start Zotero, then try again.";

    it("offers Zotero as soon as it is turned on", async () => {
      let sources: { path: string }[] = [];
      bridge({
        cite_sources: async () => sources,
        cite_add_source: async () => (sources = [{ path: "zotero" }]),
        zotero_search: async () => [{ id: "zed2021" }],
      });
      await search("zed");
      click("Use Zotero on this computer");
      await settle();
      expect(rows()).toEqual([expect.stringContaining("@zed2021"), "Pick in Zotero…", "Citation settings…"]);
      expect(editor.getText()).toBe("As [@zed");
    });

    it.each([
      [down, friendly],
      ["Better BibTeX is not available in Zotero (HTTP 404)", "Better BibTeX is not available in Zotero (HTTP 404)"],
    ])("says why a search failed and leaves out the picker: %s", async (error, shown) => {
      bridge({ zotero_search: () => Promise.reject(error) });
      await search("smi");
      expect(menu()!.textContent).toContain(shown);
      expect(menu()!.textContent).not.toContain("127.0.0.1");
      expect(rows()).toEqual([expect.stringContaining("@smith2024"), "Citation settings…"]);
    });

    it("shows that it waits for the picker, asks it once, then says why it failed", async () => {
      let fail: (error: string) => void = () => {};
      const cayw = vi.fn(() => new Promise<string>((_, reject) => (fail = reject)));
      bridge({ zotero_cayw: cayw });
      await search("wri");
      click("Pick in Zotero…");
      await settle();
      expect(menu()!.textContent).toContain("Waiting for Zotero…");
      click("Pick in Zotero…");
      expect(cayw).toHaveBeenCalledTimes(1);
      fail(down);
      await settle();
      expect(menu()!.textContent).not.toContain("Waiting");
      expect(menu()!.textContent).toContain(friendly);
      expect(editor.getText()).toBe("As [@wri");
      await type("t");
      expect(menu()!.textContent).not.toContain(friendly);
    });

    it("says why Zotero could not be turned on", async () => {
      bridge({ cite_sources: async () => [], cite_add_source: () => Promise.reject("database is locked") });
      await search("todo");
      click("Use Zotero on this computer");
      await settle();
      expect(menu()!.textContent).toContain("database is locked");
      expect(editor.getText()).toBe("As [@todo");
    });
  });

  it("stays closed while a locator or suffix is typed", async () => {
    open("As [@lee2020] here.");
    await caretAfter("[@lee2020");
    await type(", p. 3");
    expect(menu()).toBeNull();
    editor.destroy();
    open("As");
    await caretAfter("As");
    await type(" [@lee2020, p");
    expect(menu()).toBeNull();
  });

  it("adds a second source inside a finished citation", async () => {
    open("As [@lee2020] here.");
    await caretAfter("[@lee2020");
    await type("; @smi");
    expect(menu()?.textContent).toContain("Spaced Repetition");
    await enter();
    expect(editor.getText()).toBe("As [@lee2020; @smith2024] here.");
    expect(editor.state.selection.from).toBe(1 + "As [@lee2020; @smith2024]".length);
    expect(menu()).toBeNull();
  });

  it("shows one menu when it closes and opens again before the search answers", async () => {
    open("As");
    await caretAfter("As");
    await type(" [@lee2020; @smi");
    expect(document.querySelectorAll(".tiddly-citation-picker")).toHaveLength(1);
  });

  it("adds a second source to a citation that is still open", async () => {
    open("As");
    await caretAfter("As");
    await type(" [@lee2020; @smi");
    await enter();
    expect(editor.getText()).toBe("As [@lee2020; @smith2024]");
  });

  it.each([
    ["As [aside", " shows] here.", "As [aside [@smith2024] shows] here."],
    ["As [see also", "] here.", "As [see also [@smith2024]] here."],
    ["As^[See", "] here.", "As^[See [@smith2024]] here."],
  ])("keeps the brackets around a new citation: %s|%s", async (before, after, saved) => {
    open(before + after);
    await caretAfter(before);
    await type(" [@smi");
    await enter();
    expect(editor.getText()).toBe(saved);
  });

  it("adds a second source inside a citation that sits in brackets", async () => {
    open("As [see [@lee2020] too].");
    await caretAfter("[@lee2020");
    await type("; @smi");
    await enter();
    expect(editor.getText()).toBe("As [see [@lee2020; @smith2024] too].");
  });

  it("stays closed on cursor movement after an unmatched bracket", async () => {
    open("On [0, 1) see [@lee2020].");
    await caretAfter("[@lee2020");
    expect(menu()).toBeNull();
  });

  const pickInZotero = async () => {
    open("Intro");
    await caretAfter("Intro");
    await type(" [@wri");
    click("Pick in Zotero…");
  };

  it("keeps the typed text when the Zotero picker is cancelled", async () => {
    await pickInZotero();
    pick("");
    await settle();
    expect(editor.getText()).toBe("Intro [@wri");
  });

  it("replaces the typed query even after the note was edited meanwhile", async () => {
    await pickInZotero();
    editor.view.dispatch(editor.state.tr.insertText("Meanwhile. ", 1));
    editor.commands.setTextSelection(1);
    pick("[@smith2024]");
    await settle();
    expect(editor.getText()).toBe("Meanwhile. Intro [@smith2024]");
    expect(editor.state.selection.from).toBe(1);
  });

  it("keeps a source chosen while the Zotero picker was open", async () => {
    await pickInZotero();
    click(itemLabel(lee));
    pick("[@smith2024]");
    await settle();
    expect(editor.getText()).toBe("Intro [@lee2020] [@smith2024]");
  });

  it.each([
    ["Intro", " [@wri", "Intro [@writing [@smith2024]"],
    ["As [@lee2020] here.", "; @wri", "As [@lee2020; @writing] [@smith2024] here."],
  ])("never adds typed letters to the picked key: %s", async (before, query, saved) => {
    open(before);
    await caretAfter(before === "Intro" ? before : "[@lee2020");
    await type(query);
    click("Pick in Zotero…");
    await type("ting");
    pick("[@smith2024]");
    await settle();
    expect(editor.getText()).toBe(saved);
  });

  it("does not split a citation when the query is gone and the cursor is in one", async () => {
    await pickInZotero();
    editor.commands.setContent("<p>As [@lee2020] here.</p>");
    editor.commands.setTextSelection(1 + "As [@lee".length);
    pick("[@smith2024]");
    await settle();
    expect(editor.getText()).toBe("As [@lee2020] [@smith2024] here.");
  });

  it("inserts at the cursor when the typed query is gone", async () => {
    await pickInZotero();
    editor.commands.setContent("<p>Other</p>");
    editor.commands.setTextSelection(6);
    pick("[@smith2024]");
    await settle();
    expect(editor.getText()).toBe("Other[@smith2024]");
  });
});

describe("openCitationSettings", () => {
  it("asks tiddly-cite to open its settings dialog", () => {
    const listener = vi.fn();
    window.addEventListener(OPEN_SETTINGS_EVENT, listener);
    openCitationSettings();
    window.removeEventListener(OPEN_SETTINGS_EVENT, listener);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
