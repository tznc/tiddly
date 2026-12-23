import { render, waitFor, within } from "@testing-library/react";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { changeScreen, TestWiki } from "./test-utils";

describe("shell on a tablet", () => {
  let wiki: TestWiki;

  beforeEach(() => {
    render(<App />);
    wiki = new TestWiki();
  });
  afterEach(() => wiki.disposeWikiShellIframe());

  it("keeps the sidebar in a drawer, closed at start, that closes on navigation, on Escape and with its button", async () => {
    const { iframeQueries, user } = await wiki.open({ tablet: true });
    expect(iframeQueries.queryByText("Settings")).toBeNull();

    const openDrawer = async () => {
      await user.click(iframeQueries.getByRole("button", { name: "Open sidebar" }));
      return within(await iframeQueries.findByRole("dialog", { name: "Sidebar" }));
    };
    await user.click((await openDrawer()).getByText("All", { selector: "button *" }));
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());
    expect(await iframeQueries.findByPlaceholderText("Filter by title…")).toBeTruthy();

    await openDrawer();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());

    await user.click((await openDrawer()).getByRole("button", { name: "Close sidebar" }));
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());
  });

  it.each(["Open sidebar", "Show details"])("leaves no drawer behind when the window widens (%s)", async (button) => {
    const { iframeQueries, iframeWin, user } = await wiki.open({ tablet: true });
    await user.click(await iframeQueries.findByRole("button", { name: button }));
    await iframeQueries.findByRole("dialog");

    changeScreen(iframeWin, "desktop");
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());
    expect(iframeQueries.getByText("Settings")).toBeTruthy();

    changeScreen(iframeWin, "tablet");
    await iframeQueries.findByRole("button", { name: "Open sidebar" });
    expect(iframeQueries.queryByRole("dialog")).toBeNull();
  });

  it.each([{ tablet: true }, { phone: true }])("only makes text bold on Ctrl+B in the editor (%o)", async (screen) => {
    const { iframeBody, iframeQueries, user } = await wiki.open(screen);
    const text = await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");
    await user.click(text);
    (text.closest(".ProseMirror") as TiptapEditorHTMLElement).editor!.commands.selectAll();
    await user.keyboard("{Control>}b{/Control}");

    await waitFor(() => expect(iframeBody.querySelector(".ProseMirror strong")).toBeTruthy());
    expect(iframeQueries.queryByRole("dialog", { name: "Sidebar" })).toBeNull();
  });

  it("opens the inspector as a sheet from the edge of the window, for tiddlers and the graph", async () => {
    const { iframeQueries, user } = await wiki.open({ tablet: true });
    expect(iframeQueries.queryByText("Properties")).toBeNull();
    expect(iframeQueries.queryByRole("button", { name: "Details panel" })).toBeNull();

    const showDetails = await iframeQueries.findByRole("button", { name: "Show details" });
    expect(showDetails.closest("header")).toBeNull();
    await user.click(showDetails);
    const details = within(await iframeQueries.findByRole("dialog", { name: "Details" }));
    expect(details.getByText("Properties")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());

    await user.click(iframeQueries.getByRole("button", { name: "Graph view" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Show details" }));
    const graph = within(await iframeQueries.findByRole("dialog", { name: "Details" }));
    expect(await graph.findByText("In this wiki")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());

    await user.click(iframeQueries.getByRole("button", { name: "Open sidebar" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Calendar view" }));
    await waitFor(() => expect(iframeQueries.queryByRole("button", { name: "Show details" })).toBeNull());
  });
});
