import { fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler, twReloadWikiStore } from "../../src/lib/api";
import { openTitles, TestWiki, waitForTiddlerSynced } from "../test-utils";

/* Apart from tiddly-dashboard.test.tsx: each booted wiki keeps memory, and one file of both runs out of it. */
describe("a dashboard's title", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  type TiddlyWindow = Window & {
    $tw: {
      wiki: {
        addTiddler(fields: Record<string, string>): void;
        getTiddlerList(title: string): string[];
        tiddlerExists(title: string): boolean;
        getTiddlerText(title: string): string;
      };
    };
  };
  const twWiki = (iframeWin: Window) => (iframeWin as TiddlyWindow).$tw.wiki;
  const storyList = (iframeWin: Window) => twWiki(iframeWin).getTiddlerList("$:/StoryList");
  const addTiddler = (iframeWin: Window, fields: Record<string, string>) => twWiki(iframeWin).addTiddler(fields);
  const titleExists = (iframeWin: Window, title: string) => twWiki(iframeWin).tiddlerExists(title);

  const openHome = async (tiddlers: Record<string, Record<string, string>> = {}) => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    for (const [title, fields] of Object.entries(tiddlers)) await twPutTiddler(title, fields);
    await twReloadWikiStore();
    for (const title of Object.keys(tiddlers)) await waitForTiddlerSynced(session.iframeWin, title);
    await session.user.click(await session.iframeQueries.findByText("Home", { selector: "button *" }));
    await waitFor(() => expect(session.iframeDoc.querySelector(".home-notes-widget")).toBeTruthy());
    return session;
  };

  const DASHBOARD_FIELDS = { tags: "$:/tags/Dashboard", type: "text/vnd.tiddlywiki" };
  const dashboardText = (...tiles: string[]) => ["<$tiddly-dashboard>", ...tiles, "</$tiddly-dashboard>"].join("\n");

  const changeAnotherNote = async (iframeWin: Window) => {
    addTiddler(iframeWin, { title: "From another device", text: "" });
    await new Promise((resolve) => setTimeout(resolve, 300));
  };

  const titleField = ({ iframeQueries }: Awaited<ReturnType<typeof openHome>>) =>
    iframeQueries.findByRole("textbox", { name: "Dashboard name" });

  const openReading = async (...tiles: string[]) => {
    const session = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: dashboardText(...tiles) },
      Dune: { text: "Sand" },
    });
    await session.user.click(await session.iframeQueries.findByRole("button", { name: "Reading" }));
    const field = await titleField(session);
    const retype = async (name: string) => {
      await session.user.clear(field);
      await session.user.type(field, name);
    };
    return { ...session, field, retype };
  };

  const awayFromTitle = ({ iframeDoc, user }: Awaited<ReturnType<typeof openHome>>) =>
    user.click(iframeDoc.querySelector(".home-grid-body") as Element);

  it("edits a dashboard's title in the heading itself, and saves it on a click away", async () => {
    const session = await openReading();
    const { iframeDoc, iframeWin, field, retype } = session;
    expect(field.closest("h1")).toBeTruthy();
    expect(field.classList.contains("tc-title")).toBe(true);
    expect(iframeDoc.querySelector(".home-grid-header input")).toBeNull();
    await retype("Books");
    await awayFromTitle(session);
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["Books"]));
    expect(titleExists(iframeWin, "Reading")).toBe(false);
  });

  it("gives Home a title that cannot be edited", async () => {
    const { iframeDoc, iframeQueries } = await openHome();
    await iframeQueries.findByRole("heading", { level: 1, name: "Home" });
    expect(iframeDoc.querySelector(".home-grid-header [contenteditable]")).toBeNull();
  });

  it("never overwrites a note with a dashboard's name, and says so", async () => {
    const session = await openReading();
    const { iframeQueries, iframeWin, field, retype, user } = session;
    await retype("Dune");
    await awayFromTitle(session);
    expect((await iframeQueries.findByRole("alert")).textContent).toBe("“Dune” already exists. Choose another name.");
    expect(field.textContent).toBe("Reading");
    expect(storyList(iframeWin)).toEqual(["Reading"]);
    await user.type(field, "s");
    expect(iframeQueries.queryByRole("alert")).toBeNull();
  });

  it("leaves Enter and Escape to an input method that is composing", async () => {
    const { iframeWin, field, retype } = await openReading();
    await retype("Books");
    fireEvent.keyDown(field, { key: "Escape", isComposing: true });
    fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });
    expect([field.textContent, storyList(iframeWin).join()]).toEqual(["Books", "Reading"]);
  });

  it("keeps a half typed title while the dashboard draws again", async () => {
    const { iframeWin, field, retype } = await openReading('<$tile list="[title[Dune]]" title="Books"/>');
    await retype("Half typ");
    await changeAnotherNote(iframeWin);
    expect([field.isConnected, field.textContent]).toEqual([true, "Half typ"]);
    expect(field.ownerDocument.activeElement).toBe(field);
  });

  it("pastes plain text on one line into a title", async () => {
    const { iframeWin, field, user } = await openReading();
    await user.click(field);
    iframeWin.getSelection()?.selectAllChildren(field);
    await user.paste("Two \r\n\r\n  lines");
    expect(field.textContent).toBe("Two lines");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["Two lines"]));
  });

  it("saves the title and still opens the note that was clicked", async () => {
    const session = await openReading('<$tile list="[title[Dune]]" title="Books"/>');
    const { iframeDoc, iframeQueries, iframeWin, retype, user } = session;
    await retype("Shelf");
    await user.click(await iframeQueries.findByRole("button", { name: "Dune" }));
    await waitFor(() => expect(titleExists(iframeWin, "Shelf")).toBe(true));
    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["Dune"]));
    expect(titleExists(iframeWin, "Reading")).toBe(false);
  });

  it("copies under the typed title when Duplicate is picked during a rename", async () => {
    const { iframeQueries, iframeWin, retype, user } = await openReading();
    await retype("Shelf");
    await user.click(await iframeQueries.findByRole("button", { name: "Dashboard menu" }));
    await user.click(await iframeQueries.findByRole("menuitem", { name: "Duplicate" }));
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["Shelf copy"]));
    expect([titleExists(iframeWin, "Shelf"), titleExists(iframeWin, "Reading")]).toEqual([true, false]);
  });

  it("saves the title and keeps editing tiles when Edit tiles is clicked", async () => {
    const { iframeQueries, iframeWin, retype, user } = await openReading('<$tile note="Dune"/>');
    await retype("Shelf");
    await user.click(await iframeQueries.findByRole("button", { name: "Edit tiles" }));
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["Shelf"]));
    await iframeQueries.findByRole("button", { name: "Done" });
  });

  it("saves a half typed title when the dashboard itself changes", async () => {
    const { iframeWin, retype } = await openReading();
    await retype("Shelf");
    addTiddler(iframeWin, { title: "Reading", ...DASHBOARD_FIELDS, text: dashboardText('<$tile note="Dune"/>') });
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["Shelf"]));
    expect(titleExists(iframeWin, "Reading")).toBe(false);
  });

  it("saves both names when a tile is renamed during a rename of the dashboard", async () => {
    const { iframeDoc, iframeQueries, iframeWin, retype, user } = await openReading('<$tile note="Dune"/>');
    await user.click(await iframeQueries.findByRole("button", { name: "Edit tiles" }));
    await retype("Shelf");
    await user.click(await iframeQueries.findByRole("button", { name: "Rename Dune" }));
    await iframeQueries.findByRole("textbox", { name: "Tile name" });
    await user.keyboard("Sand{Enter}");
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["Shelf"]));
    await waitFor(() => expect(iframeDoc.querySelector(".home-widget-card")?.textContent).toContain("Sand"));
    expect(titleExists(iframeWin, "Reading")).toBe(false);
  });

  const renameByEnter = async (session: Awaited<ReturnType<typeof openReading>>, name: string) => {
    const field = await titleField(session);
    await session.user.clear(field);
    await session.user.type(field, `${name}{Enter}`);
    await waitFor(() => expect(storyList(session.iframeWin)).toEqual([name]));
  };

  it("puts removed tiles back after the dashboard is renamed", async () => {
    const tiles = ['<$tile note="Dune"/>', '<$tile list="[title[Dune]]" title="Books"/>'];
    const session = await openReading(...tiles);
    const { iframeQueries, iframeWin, user } = session;
    const click = async (name: string) => user.click(await iframeQueries.findByRole("button", { name }));
    const tilesOf = (title: string) =>
      (iframeWin as Window & { $tw: { wiki: { getTiddlerText(title: string): string } } }).$tw.wiki.getTiddlerText(
        title,
      );
    await click("Edit tiles");
    await click("Remove Dune");
    await click("Remove Books");
    await renameByEnter(session, "Shelf");
    await renameByEnter(session, "Attic");
    await click("Undo: put back Books");
    await renameByEnter(session, "Loft");
    await click("Undo: put back Dune");
    await waitFor(() => expect(tilesOf("Loft")).toBe(dashboardText(...tiles)));
    expect(["Reading", "Shelf", "Attic"].filter((title) => titleExists(iframeWin, title))).toEqual([]);
  });

  it("leaves the cursor at the end of a title renamed by Enter", async () => {
    const session = await openReading();
    await renameByEnter(session, "Shelf");
    const field = await titleField(session);
    await waitFor(() => expect(field.ownerDocument.activeElement).toBe(field));
    await session.user.keyboard("!");
    expect(field.textContent).toBe("Shelf!");
  });

  it("puts the cursor in the selected title of a duplicate", async () => {
    const session = await openReading();
    const { iframeQueries, iframeWin, user } = session;
    await user.click(await iframeQueries.findByRole("button", { name: "Dashboard menu" }));
    await user.click(await iframeQueries.findByRole("menuitem", { name: "Duplicate" }));
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["Reading copy"]));
    const field = await titleField(session);
    await waitFor(() => expect(field.textContent).toBe("Reading copy"));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(field.ownerDocument.activeElement === field).toBe(true);
    await user.keyboard("Films{Enter}");
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["Films"]));
  });

  it("keeps tiles, embeds and canvas cards on a dashboard that is renamed", async () => {
    const session = await openReading();
    const { iframeWin, retype, user } = session;
    const canvas = { tags: "$:/tags/Canvas", type: "application/json" };
    addTiddler(iframeWin, {
      title: "Other",
      ...DASHBOARD_FIELDS,
      text: dashboardText('<$tile links="Reading Dune"/>'),
    });
    addTiddler(iframeWin, { title: "Embeds", text: "{{Reading}} [[Reading]] Reading" });
    addTiddler(iframeWin, { title: "Md", type: "text/x-markdown", text: "![[Reading]]\n\n{{Reading}}\n" });
    addTiddler(iframeWin, { title: "Map", ...canvas, text: JSON.stringify({ Reading: "0,0" }) });
    await retype("My shelf");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(titleExists(iframeWin, "My shelf")).toBe(true));
    const text = (title: string) => twWiki(iframeWin).getTiddlerText(title);
    expect(text("Other")).toBe(dashboardText('<$tile links="[[My shelf]] Dune"/>'));
    expect(text("Embeds")).toBe("{{My shelf}} [[My shelf]] Reading");
    expect(text("Md")).toBe("![[My shelf]]\n\n{{My shelf}}\n");
    expect(Object.keys(JSON.parse(text("Map")))).toEqual(["My shelf"]);
  });
});
