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
    const focused = () => iframeBody.ownerDocument.activeElement?.getAttribute("aria-label");
    const isOpen = () => iframeBody.querySelector('[role="menu"]') !== null;
    return { ...opened, names, focused, isOpen };
  };

  it("moves through its entries with the arrow keys, Home and End", async () => {
    const { user, names, focused } = await openMenu();
    const all = names();
    expect(all).toContain("permalink");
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

  it("has no Delete while the toolbar has Move to trash", async () => {
    const { iframeQueries, names } = await openMenu();
    expect(iframeQueries.getByRole("button", { name: "Move to trash" })).toBeTruthy();
    expect(names()).not.toContain("Delete this tiddler");
  });

  it("has Delete when the Trash plugin is off", async () => {
    const { iframeQueries, names } = await openMenu(["$:/plugins/tiddly-trash"]);
    expect(iframeQueries.queryByRole("button", { name: "Move to trash" })).toBeNull();
    expect(names()).toContain("Delete this tiddler");
  });
});
