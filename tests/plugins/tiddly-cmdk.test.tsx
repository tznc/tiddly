import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { openNote, TestWiki, waitForTiddlerSynced } from "../test-utils";

describe("cmdk integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openPaletteWithStubbedSearch = async (notes: Record<string, string | Record<string, string>>) => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    const { iframeQueries, iframeWin, user } = session;
    for (const [title, note] of Object.entries(notes)) {
      await twPutTiddler(title, typeof note === "string" ? { text: note } : note);
    }
    iframeWin.postMessage({ type: "tiddly:window-focused" }, "*");
    for (const title of Object.keys(notes)) await waitForTiddlerSynced(iframeWin, title);
    const bridge = (iframeWin as unknown as { __TW_TAURI_BRIDGE__: { semantic_search: unknown } }).__TW_TAURI_BRIDGE__;
    const real = bridge.semantic_search;
    onTestFinished(() => void (bridge.semantic_search = real));
    const waiting = new Map<string, (response: unknown) => void>();
    bridge.semantic_search = (query: string) => new Promise((resolve) => waiting.set(query, resolve));
    const answer = async (query: string, titles: string[]) => {
      await waitFor(() => expect(waiting.has(query)).toBe(true));
      const results = titles.map((title) => ({ title, score: 1, snippet: `About ${title}`, matchKinds: ["dense"] }));
      waiting.get(query)!({ results });
      await waitFor(() => expect(iframeQueries.queryByText("Searching related notes…")).toBeNull());
    };

    await user.keyboard("{Meta>}k{/Meta}");
    const input = await iframeQueries.findByPlaceholderText("Search, jump, or run a command…");
    const rows = () =>
      iframeQueries.queryAllByRole("option").map((row: HTMLElement) => row.querySelector(".lbl")?.textContent);
    const highlightedAndAnnounced = () => {
      const row = iframeQueries.queryByRole("option", { selected: true });
      const shownInput = iframeQueries.getByRole("combobox");
      expect(shownInput.getAttribute("aria-activedescendant")).toBe(row?.id);
      return row?.querySelector(".lbl")?.textContent;
    };
    const opened = (title: string) =>
      waitFor(() =>
        expect((iframeWin as unknown as { $tw: any }).$tw.wiki.getTiddlerList("$:/StoryList")[0]).toBe(title),
      );
    return { ...session, input, answer, rows, highlightedAndAnnounced, opened };
  };

  it("puts notes above the actions only when a title matches what is typed", async () => {
    const { input, answer, rows, highlightedAndAnnounced, opened, user } = await openPaletteWithStubbedSearch({
      "Zettel one": "An idea.",
      "Spring jobs": "Sort the zettel box.",
    });
    await user.type(input, "zettel box");
    await waitFor(() => expect(rows()).toEqual(["Spring jobs"]));
    await user.clear(input);
    await user.type(input, "new zettel");
    await waitFor(() => expect(highlightedAndAnnounced()).toBe("New zettel"));
    await answer("new zettel", ["Zettel one"]);
    expect(rows()).toEqual(["New zettel", "Zettel one"]);
    await user.clear(input);

    await user.type(input, "zettel");
    await waitFor(() => expect(rows()).toEqual(["Zettel one", "Spring jobs", "Zettelkasten", "New zettel"]));
    await waitFor(() => expect(highlightedAndAnnounced()).toBe("Zettel one"));
    await answer("zettel", ["Spring jobs", "Zettel one"]);
    expect(rows()).toEqual(["Zettel one", "Spring jobs", "Zettelkasten", "New zettel"]);
    await user.keyboard("{Enter}");
    await opened("Zettel one");
  });

  it("lets a note row's title and tag take their own direction", async () => {
    const { input, iframeQueries, user } = await openPaletteWithStubbedSearch({
      "שלום עולם": { text: "An idea.", tags: "עבודה" },
    });
    await user.type(input, "שלום");
    const row = await iframeQueries.findByRole("option", { name: /שלום עולם.*עבודה/ });
    expect(row.querySelector(".lbl")?.getAttribute("dir")).toBe("auto");
    expect(within(row).getByText("עבודה").getAttribute("dir")).toBe("auto");
  });

  it("scrolls back to the highlighted note when the notes move above the actions", async () => {
    const { input, rows, user } = await openPaletteWithStubbedSearch({ "Zettel one": "An idea." });
    const list = input.ownerDocument.querySelector("[cmdk-list]")!;
    await user.type(input, "new zettel");
    await waitFor(() => expect(rows()).toEqual(["New zettel"]));
    await user.clear(input);
    list.scrollTop = 300;
    await user.type(input, "zettel");
    await waitFor(() => expect(rows()).toEqual(["Zettel one", "Zettelkasten", "New zettel"]));
    await waitFor(() => expect(list.scrollTop).toBe(0));
  });

  it("offers a new note with the typed name once the search finds nothing", async () => {
    const { input, answer, rows, highlightedAndAnnounced, opened, user, iframeQueries, iframeBody, iframeWin } =
      await openPaletteWithStubbedSearch({ "Zettel one": "An idea." });
    const headings = () =>
      [...input.closest("[cmdk-root]")!.querySelectorAll("[cmdk-group-heading]")].map((node) => node.textContent);
    await user.type(input, "Qqqzz plan");
    await waitFor(() => expect(rows()).toEqual([]));
    expect(headings()).toEqual([]);
    expect(iframeQueries.queryByText("No results found.")).toBeNull();
    expect(iframeQueries.queryByText("↵")).toBeNull();

    await answer("Qqqzz plan", []);
    await waitFor(() => expect(rows()).toEqual(["New note “Qqqzz plan”"]));
    await waitFor(() => expect(highlightedAndAnnounced()).toBe("New note “Qqqzz plan”"));
    expect(iframeQueries.getByText("create")).toBeTruthy();

    await user.keyboard("{Enter}");
    await opened("Qqqzz plan");
    const { fields } = (iframeWin as unknown as { $tw: any }).$tw.wiki.getTiddler("Qqqzz plan");
    expect(fields.type).toBe("text/vnd.tiddlywiki");
    expect(fields.tags ?? []).toEqual([]);
    await waitFor(() => expect(iframeBody.ownerDocument.activeElement?.closest(".ProseMirror")).toBeTruthy());
    expect(iframeQueries.queryByRole("dialog", { name: "Command Menu" })).toBeNull();
  });

  it("offers no new note for a name that no note can have", async () => {
    const { input, answer, rows, iframeQueries, user } = await openPaletteWithStubbedSearch({});
    await user.type(input, "$:/nope");
    await answer("$:/nope", []);
    await iframeQueries.findByText("No results found.");
    expect(rows()).toEqual([]);
    expect(iframeQueries.queryByText("↵")).toBeNull();
  });

  it("Enter opens the highlighted note before and after the semantic search returns", async () => {
    const { input, answer, rows, highlightedAndAnnounced, opened, user } = await openPaletteWithStubbedSearch({
      "Roof repair": "Call about the roof.",
      "Spring jobs": "Start with the roof repair.",
    });
    await user.type(input, "roof repair");
    await waitFor(() => expect(highlightedAndAnnounced()).toBe("Roof repair"));

    await answer("roof repair", ["Roof repair", "Spring jobs"]);
    expect(rows()).toEqual(["Roof repair", "Spring jobs"]);
    await waitFor(() => expect(highlightedAndAnnounced()).toBe("Roof repair"));

    await user.keyboard("{Enter}");
    await opened("Roof repair");
  });

  it("lists title matches first, in both searches", async () => {
    const { input, answer, rows, highlightedAndAnnounced, user } = await openPaletteWithStubbedSearch({
      "Autumn jobs": "Order slates.",
      Slates: "For the shed.",
    });
    await user.type(input, "slates");
    await waitFor(() => expect(rows()).toEqual(["Slates", "Autumn jobs"]));
    await answer("slates", ["Autumn jobs", "Slates"]);
    expect(rows()).toEqual(["Slates", "Autumn jobs"]);
    await waitFor(() => expect(highlightedAndAnnounced()).toBe("Slates"));
  });

  it("keeps the chosen note, also over one that differs only in case, while it is listed", async () => {
    const { input, answer, highlightedAndAnnounced, opened, rows, user } = await openPaletteWithStubbedSearch({
      Pond: "water",
      pond: "water",
      "Pond pump": "water",
    });
    await user.type(input, "pon");
    await waitFor(() => expect(rows()).toHaveLength(3));
    const [first, second, third] = rows() as string[];
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(highlightedAndAnnounced()).toBe(second));

    await answer("pon", [third, first, second]);
    await waitFor(() => expect(highlightedAndAnnounced()).toBe(second));
    await user.type(input, "d");
    await waitFor(() => expect(highlightedAndAnnounced()).toBe(second));

    await answer("pond", [third, first]);
    await waitFor(() => expect(highlightedAndAnnounced()).toBe(third));
    await user.keyboard("{Enter}");
    await opened(third);
  });

  it("shows each note as its title, its words and up to two tags, after either search", async () => {
    const { input, answer, user, iframeQueries } = await openPaletteWithStubbedSearch({
      Bare: "",
      Shed: { text: "Sharpen the [[shears]].", tags: "$:/tags/Hidden home repair spring" },
      Photo: { text: "aGVsbG8=", type: "image/png" },
    });
    await user.type(input, "h");
    const row = (title: string) => iframeQueries.getByRole("option", { name: new RegExp(`^${title}`) });

    await waitFor(() => expect(row("Shed").textContent).toBe("ShedSharpen the shears.homerepair+1"));
    expect(row("Photo").textContent).toBe("Photo");

    await answer("h", ["Shed", "Bare"]);
    expect(row("Shed").textContent).toBe("ShedAbout Shedhomerepair+1");
    expect(row("Bare").textContent).toBe("BareAbout Bare");
  });

  it("says when more notes match than the 25 it lists, after either search", async () => {
    const titles = Array.from({ length: 27 }, (_, i) => `Meeting ${String(i + 1).padStart(2, "0")}`);
    const { input, answer, rows, user, iframeQueries } = await openPaletteWithStubbedSearch(
      Object.fromEntries(titles.map((title) => [title, "agenda"])),
    );
    const line = () => iframeQueries.queryByText("Showing the first 25 notes. Type more to narrow the list.");
    const listed = () => rows().filter((title: string) => title.startsWith("Meeting"));
    expect(line()).toBeNull();

    await user.type(input, "meeting");
    await waitFor(() => expect(listed()).toHaveLength(25));
    expect(line()).toBeTruthy();
    expect(line()?.closest('[role="option"]')).toBeNull();
    await answer("meeting", titles.slice(0, 25));
    expect(line()).toBeTruthy();

    await user.type(input, " 0");
    await answer("meeting 0", titles.slice(0, 9));
    expect(listed()).toHaveLength(9);
    expect(line()).toBeNull();

    await user.clear(input);
    await user.type(input, "weekly sync");
    await answer("weekly sync", titles.slice(0, 26));
    expect(listed()).toEqual(titles.slice(0, 25));
    expect(line()).toBeTruthy();
  });

  it("with nothing typed, lists the five last changed notes first, with the newest highlighted", async () => {
    const { input, rows, highlightedAndAnnounced, opened, user, iframeBody, iframeQueries } =
      await openPaletteWithStubbedSearch({
        Birch: "x",
        Elm: "x",
        Ash: "x",
        Oak: "x",
        Fir: "x",
        Cedar: "x",
      });
    const headings = (): string[] =>
      [...iframeBody.ownerDocument.querySelectorAll("[cmdk-group-heading]")].map(
        (heading) => (heading as Element).textContent ?? "",
      );

    await waitFor(() => expect(rows().slice(0, 5)).toEqual(["Cedar", "Fir", "Oak", "Ash", "Elm"]));
    await waitFor(() => expect(highlightedAndAnnounced()).toBe("Cedar"));
    expect(headings().filter((name) => !name.startsWith("This note"))).toEqual(["Recent", "Actions", "View", "Notes"]);
    expect(rows().filter((title: string) => title === "Cedar")).toHaveLength(1);
    expect(rows()).toContain("Birch");

    const highlighted = () => iframeQueries.queryByRole("option", { selected: true })?.textContent;
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(highlightedAndAnnounced()).toBe("Fir"));
    await user.type(input, "fi");
    await waitFor(() => expect(headings()).not.toContain("Recent"));
    expect(highlighted()).toMatch(/^Fir/);
    await user.clear(input);
    await waitFor(() => expect(headings()).toContain("Recent"));
    expect(highlighted()).toMatch(/^Fir/);
    await user.keyboard("{Enter}");
    await opened("Fir");
  });

  it("Enter opens a note named like a command's other words; the command is listed below it", async () => {
    const { input, rows, highlightedAndAnnounced, opened, iframeWin, user } = await openPaletteWithStubbedSearch({
      Todo: "Milk.",
      Agenda: "Monday.",
    });
    const command = (label: string, extra: object) => ({
      id: label,
      label,
      run: () => undefined,
      ...extra,
    });
    (iframeWin as Window & { $tw?: any }).$tw.tiddlyCmdkCommands = [
      command("Set task state…", { keywords: "todo" }),
      command("Open agenda", { keywords: "org", scope: "app" }),
    ];
    openNote(iframeWin, "Agenda");
    await user.keyboard("{Meta>}k{/Meta}{Meta>}k{/Meta}");
    const box = () => input.ownerDocument.querySelector('[role="dialog"] [cmdk-input]') as HTMLInputElement;
    await waitFor(() => expect(box()).toBeTruthy());

    await user.type(box(), "agenda");
    await waitFor(() => expect(rows()).toEqual(["Agenda", "Open agenda"]));
    await user.clear(box());
    await user.type(box(), "todo");
    await waitFor(() => expect(rows()).toEqual(["Todo", "Set task state…"]));
    await waitFor(() => expect(highlightedAndAnnounced()).toBe("Todo"));
    await user.keyboard("{Enter}");
    await opened("Todo");
  });

  it("a page whose whole name is typed comes before the notes; part of its name keeps the notes first", async () => {
    const { input, rows, highlightedAndAnnounced, user } = await openPaletteWithStubbedSearch({ "Trash talk": "x" });
    await user.type(input, "tras");
    await waitFor(() => expect(rows()).toEqual(["Trash talk", "Trash"]));
    await user.type(input, "H");
    await waitFor(() => expect(rows()).toEqual(["Trash", "Trash talk"]));
    await user.clear(input);
    await user.type(input, "TRASH");
    await waitFor(() => expect(highlightedAndAnnounced()).toBe("Trash"));
  });

  it("calls the open note a note", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Shed", { text: "shears" });
    await waitForTiddlerSynced(iframeWin, "Shed");
    openNote(iframeWin, "Shed");
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.tiddlyCmdkCommands = [{ id: "test:pin", label: "Pin", run: () => undefined }];

    await user.keyboard("{Meta>}k{/Meta}");

    expect(await iframeQueries.findByText("This note: Shed")).toBeTruthy();
  });

  it("opens command palette and navigates to selected note", async () => {
    render(<App />);
    wiki = new TestWiki();

    const title = "Cmdk Target Note";
    const { iframeQueries, user } = await wiki.open();
    await twPutTiddler(title, { text: "palette target" });

    await user.keyboard("{Meta>}k{/Meta}");
    const searchInput = await iframeQueries.findByPlaceholderText("Search, jump, or run a command…");
    await user.type(searchInput, "Cmdk Target Note");
    const targetItem = await iframeQueries.findByText(title);
    await user.click(targetItem);
    await iframeQueries.findByText(title, { selector: ".tc-title" });
  });

  it("lists the note types that plugins offer and creates the one picked", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Recipe kind", {
      tags: "$:/tags/tiddly/note-type",
      caption: "Recipe",
      "new-title": "New recipe",
      "new-tags": "Recipe",
    });
    await waitForTiddlerSynced(iframeWin, "Recipe kind");

    await user.keyboard("{Meta>}k{/Meta}");
    for (const name of ["New note", "New journal", "New drawing", "New zettel", "New canvas"]) {
      expect(await iframeQueries.findByRole("option", { name })).toBeTruthy();
    }
    await user.type(await iframeQueries.findByPlaceholderText("Search, jump, or run a command…"), "new rec");
    expect(iframeQueries.queryByRole("option", { name: "New note" })).toBeNull();
    await user.click(await iframeQueries.findByRole("option", { name: "New recipe" }));
    await iframeQueries.findByText("New recipe", { selector: ".tc-title" });
  });

  it("opens today's journal entry, and creates it only once it is written", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, iframeWin, user } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "$:/config/NewJournal/Tags", text: "Journal [[Day log]]" });
    const today = $tw.utils.formatDateString(new Date(), "DDth MMM YYYY");

    await user.keyboard("{Control>}k{/Control}");
    await user.click(await iframeQueries.findByRole("option", { name: "New journal" }));
    const editor = await waitFor(() => {
      const element = iframeBody.querySelector("section[data-day] .ProseMirror");
      expect(element).toBeTruthy();
      return element as HTMLElement;
    });
    expect($tw.wiki.getTiddler(today)).toBeUndefined();

    await user.click(editor);
    await user.keyboard("Rain");
    await waitFor(() => expect($tw.wiki.getTiddler(today)?.fields.text).toBe("Rain"));
    expect($tw.wiki.getTiddler(today).fields.tags).toEqual(["Journal", "Day log"]);
  });

  it("shows the kind of a note it finds", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Atlas", { tags: "$:/tags/Canvas", type: "application/json", text: '{"Plan":"1,2"}' } as never);
    await waitForTiddlerSynced(iframeWin, "Atlas");
    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(await iframeQueries.findByPlaceholderText("Search, jump, or run a command…"), "Atlas");
    const found = await iframeQueries.findByRole("option", { name: /^Atlas.*Canvas$/ });
    await waitFor(() => expect(iframeQueries.queryByText("Searching related notes…")).toBeNull());
    expect(found.textContent).not.toContain("1,2");
  });

  it("never lists the results of an earlier search under the text typed now", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Garden plan", { text: "beds and paths" });
    await twPutTiddler("Meeting notes", { text: "agenda" });
    iframeWin.postMessage({ type: "tiddly:window-focused" }, "*");
    await waitForTiddlerSynced(iframeWin, "Garden plan");
    await waitForTiddlerSynced(iframeWin, "Meeting notes");
    const bridge = (iframeWin as unknown as { __TW_TAURI_BRIDGE__: { semantic_search: unknown } }).__TW_TAURI_BRIDGE__;
    const searches: string[] = [];
    bridge.semantic_search = (query: string) => {
      searches.push(query);
      if (query !== "garden") return new Promise(() => undefined);
      return Promise.resolve({
        results: [{ title: "Garden plan", score: 1, snippet: "found", matchKinds: ["title"] }],
      });
    };

    await user.keyboard("{Meta>}k{/Meta}");
    const searchInput = await iframeQueries.findByPlaceholderText("Search, jump, or run a command…");
    await user.type(searchInput, "garden");
    await iframeQueries.findByText("found");
    await user.clear(searchInput);
    await user.type(searchInput, "meet");

    expect(iframeQueries.getByRole("option", { name: /^Meeting notes/ })).toBeTruthy();
    expect(iframeQueries.queryByRole("option", { name: /Garden plan/ })).toBeNull();
    await waitFor(() => expect(searches).toEqual(["garden", "meet"]));
    expect(iframeQueries.queryByRole("option", { name: /Garden plan/ })).toBeNull();
  });

  it("Ctrl+K opens the command menu and Escape closes it", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();

    await user.keyboard("{Control>}k{/Control}");
    await iframeQueries.findByRole("dialog", { name: "Command Menu" });
    await iframeQueries.findByRole("option", { name: "New note" });

    await user.keyboard("{Escape}");
    await waitFor(() => expect(iframeQueries.queryByRole("dialog", { name: "Command Menu" })).toBeNull());
  });

  it("the New note action creates and opens a note", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, user } = await wiki.open();

    await user.keyboard("{Control>}k{/Control}");
    await user.click(await iframeQueries.findByRole("option", { name: "New note" }));

    await waitFor(() =>
      expect(iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"]')).toBeTruthy(),
    );
    await waitFor(() => expect(iframeQueries.queryByRole("dialog", { name: "Command Menu" })).toBeNull());
  });

  it("respects editor.readonly on existing untitled note", async () => {
    render(<App />);
    wiki = new TestWiki();

    const { iframeBody, iframeWin } = await wiki.open();

    await twPutTiddler("Untitled", {
      text: "Read-only note",
      type: "text/x-markdown",
      "editor.readonly": "yes",
    });

    await waitFor(() => {
      const tw = (
        iframeWin as unknown as {
          $tw: { wiki: { getTiddler(t: string): { fields?: Record<string, unknown> } | undefined } };
        }
      ).$tw;
      expect(tw.wiki.getTiddler("Untitled")?.fields?.["editor.readonly"]).toBe("yes");
    });

    openNote(iframeWin, "Untitled");

    await waitFor(() => {
      const frame = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"]');
      const editor = frame?.querySelector(".ProseMirror");
      expect(editor).toBeTruthy();
      expect(editor?.getAttribute("contenteditable")).toBe("false");
    });
  });
});
