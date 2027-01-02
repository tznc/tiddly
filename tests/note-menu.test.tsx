import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

describe("the More menu of a note", () => {
  let wiki: TestWiki;

  beforeEach(() => {
    render(<App />);
    wiki = new TestWiki();
  });
  afterEach(() => wiki.disposeWikiShellIframe());

  const openMenu = async (disabledPlugins: string[] = []) => {
    const search = `?disabledPlugins=${encodeURIComponent(JSON.stringify(disabledPlugins))}`;
    const opened = await wiki.open({ search });
    const { iframeBody, iframeQueries, user } = opened;
    await user.click(await iframeQueries.findByTitle("More actions", { selector: "button" }));
    await iframeQueries.findByRole("menu", { name: "More actions" });
    const names = () =>
      [...iframeBody.querySelectorAll('[role="menu"] [role="menuitem"]')].map((item) =>
        item.getAttribute("aria-label"),
      );
    const groups = () =>
      [...iframeBody.querySelectorAll('[role="menu"] [role="group"]')]
        .map((group) => [...group.querySelectorAll('[role="menuitem"]')].map((item) => item.getAttribute("aria-label")))
        .filter((group) => group.length > 0);
    const focused = () => iframeBody.ownerDocument.activeElement?.getAttribute("aria-label");
    const isOpen = () => iframeBody.querySelector('.tc-popup:not([hidden]) > [role="menu"]') !== null;
    return { ...opened, names, groups, focused, isOpen };
  };

  it("moves through its entries with the arrow keys, Home and End", async () => {
    const { user, names, focused } = await openMenu();
    const all = names();
    expect(all).toContain("Copy");
    await waitFor(() => expect(focused()).toBe(all[0]));
    await user.keyboard("{ArrowDown}");
    expect(focused()).toBe(all[1]);
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(focused()).toBe(all.at(-1));
    await user.keyboard("{ArrowDown}");
    expect(focused()).toBe(all[0]);
    await user.keyboard("{End}");
    expect(focused()).toBe(all.at(-1));
    await user.keyboard("{Home}");
    expect(focused()).toBe(all[0]);
  });

  it("closes on Escape and gives focus back to its button", async () => {
    const { user, isOpen, focused } = await openMenu();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(isOpen()).toBe(false));
    expect(focused()).toBe("more");
  });

  it("closes on a click outside", async () => {
    const { user, isOpen, iframeQueries } = await openMenu();
    await user.click(iframeQueries.getByRole("navigation", { name: "Breadcrumb" }));
    await waitFor(() => expect(isOpen()).toBe(false));
  });

  it("has no Delete while it has Move to trash", async () => {
    const { names } = await openMenu();
    expect(names()).toContain("Move to trash");
    expect(names()).not.toContain("Delete this tiddler");
  });

  it("groups its entries in a fixed order, Move to trash last, and the arrow keys follow it", async () => {
    const { user, groups, names, focused } = await openMenu();
    await waitFor(() =>
      expect(groups()).toEqual([
        ["new here", "Clone this tiddler", "Edit this tiddler", "Edit source", "Copy"],
        ["Export", "Preview", "Version history"],
        ["Mark done", "Snooze note", "Remind me about this", "Convert to Zettel"],
        ["Details", "new journal here", "close others", "close", "fold other tiddlers", "fold tiddler"],
        ["AI actions", "Cycle task state"],
        ["Move to trash"],
      ]),
    );
    await waitFor(() => expect(focused()).toBe(names()[0]));
    for (const name of names().slice(1)) {
      await user.keyboard("{ArrowDown}");
      expect(focused()).toBe(name);
    }
    await user.keyboard("{Home}{End}");
    expect(focused()).toBe("Move to trash");
  });

  it("puts the buttons of other plugins before Move to trash, whatever their titles hold", async () => {
    const { groups, iframeWin } = await openMenu();
    const { $tw } = iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: Record<string, string>): void } } };
    const others = { Frob: "$:/plugins/someone/ui/Frob Button", Close: "$:/x/br ]] acket", Open: "[[lead" };
    for (const [caption, title] of Object.entries(others)) {
      $tw.wiki.addTiddler({
        title,
        tags: "$:/tags/ViewToolbar",
        caption,
        text: `<$button aria-label="${caption}">${caption}</$button>`,
      });
    }
    await waitFor(() =>
      expect(groups().slice(-2)).toEqual([expect.arrayContaining(Object.keys(others)), ["Move to trash"]]),
    );
  });

  it("has Delete in the place of Move to trash when the Trash plugin is off", async () => {
    const { groups, names } = await openMenu(["$:/plugins/tiddly-trash"]);
    expect(names()).not.toContain("Move to trash");
    expect(groups().at(-1)).toEqual(["Delete this tiddler"]);
  });

  it("shows starred entries in the toolbar of every note, and keeps them in the menu", async () => {
    const { iframeBody, iframeQueries, isOpen, names, user } = await openMenu();
    const toolbar = () =>
      [...iframeBody.querySelectorAll(".tc-tiddler-controls button:not([role])")].map((button) =>
        button.getAttribute("aria-label"),
      );
    const star = (checked: boolean) =>
      iframeQueries.findByRole("menuitemcheckbox", { name: "Show in toolbar: Move to trash", checked });
    expect(toolbar()).toEqual(["more"]);

    expect(iframeBody.querySelector('[role="menu"] a')).toBeNull();
    await user.click(await star(false));
    await waitFor(() => expect(toolbar()).toEqual(["more", "Move to trash"]));
    expect(isOpen()).toBe(true);
    expect(names()).toContain("Move to trash");

    await user.click(await star(true));
    await waitFor(() => expect(toolbar()).toEqual(["more"]));
  });

  it("keeps its place while stars widen and narrow the toolbar", async () => {
    const { iframeBody, iframeQueries, iframeWin, user } = await openMenu();
    const popup = iframeBody.querySelector<HTMLElement>(".tiddly-note-menu")!.parentElement!;
    const toolbar = popup.closest<HTMLElement>(".tc-tiddler-controls")!;
    Object.defineProperty(popup, "offsetParent", { value: toolbar });
    toolbar.getBoundingClientRect = () => {
      const width = 30 * toolbar.querySelectorAll("button:not([role])").length;
      return { left: 720 - width, right: 720, top: 0, bottom: 20, width, height: 20 } as DOMRect;
    };
    const star = (checked: boolean) =>
      iframeQueries.findByRole("menuitemcheckbox", { name: "Show in toolbar: Move to trash", checked });
    iframeWin.dispatchEvent(new Event("resize"));
    const { left } = popup.style;
    expect(left).toContain("100%");

    await user.click(await star(false));
    await star(true);
    expect(popup.style.left).toBe(left);
    await user.click(await star(true));
    await star(false);
    expect(popup.style.left).toBe(left);
  });

  it("reaches the star of an entry with the right arrow key", async () => {
    const { user, names, focused } = await openMenu();
    const all = names();
    await waitFor(() => expect(focused()).toBe(all[0]));
    await user.keyboard("{ArrowRight}");
    expect(focused()).toMatch(/^Show in toolbar: /);
    await user.keyboard("{ArrowDown}");
    expect(focused()).toBe(all[1]);
    await user.keyboard("{ArrowRight}{ArrowLeft}");
    expect(focused()).toBe(all[1]);
  });

  it("closes and keeps the dialog of the entry open", async () => {
    const { user, isOpen, iframeQueries } = await openMenu();
    await user.click(iframeQueries.getByRole("menuitem", { name: "Version history" }));
    await waitFor(() => expect(isOpen()).toBe(false));
    expect(await iframeQueries.findByRole("dialog", { name: /Version history/ })).toBeTruthy();
  });

  it("has the links to the note and to all open notes under Copy", async () => {
    const { user, names, isOpen, iframeQueries } = await openMenu();
    expect(names()).not.toContain("permalink");
    await user.click(iframeQueries.getByRole("menuitem", { name: "Copy" }));
    await waitFor(() => expect(names()).toEqual(expect.arrayContaining(["Copy", "permalink", "permaview"])));
    await user.click(iframeQueries.getByRole("menuitem", { name: "permalink" }));
    await waitFor(() => expect(isOpen()).toBe(false));
  });
});
