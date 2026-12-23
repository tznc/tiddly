import { render, waitFor, within } from "@testing-library/react";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

describe("shell on a tablet", () => {
  let wiki: TestWiki;

  beforeEach(() => {
    render(<App />);
    wiki = new TestWiki();
  });
  afterEach(() => wiki.disposeWikiShellIframe());

  it("keeps the sidebar as a column that only the header button hides", async () => {
    const { iframeQueries, user } = await wiki.open({ tablet: true });
    const column = () => iframeQueries.getByText("Settings").closest("[data-slot=sidebar-wrapper]")!;
    expect(column().hasAttribute("inert")).toBe(false);

    await user.click(iframeQueries.getByText("All", { selector: "button *" }));
    expect(column().hasAttribute("inert")).toBe(false);

    await user.click(iframeQueries.getByRole("button", { name: "Hide sidebar" }));
    await waitFor(() => expect(column().hasAttribute("inert")).toBe(true));
    await user.click(iframeQueries.getByRole("button", { name: "Show sidebar" }));
    await waitFor(() => expect(column().hasAttribute("inert")).toBe(false));
  });

  it.each([{ tablet: true }, { phone: true }])("only makes text bold on Ctrl+B in the editor (%o)", async (screen) => {
    const { iframeBody, iframeDoc, iframeQueries, user } = await wiki.open(screen);
    const text = await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");
    await user.click(text);
    (text.closest(".ProseMirror") as TiptapEditorHTMLElement).editor!.commands.selectAll();
    await user.keyboard("{Control>}b{/Control}");

    await waitFor(() => expect(iframeBody.querySelector(".ProseMirror strong")).toBeTruthy());
    expect(iframeDoc.querySelector("[data-slot=sidebar-wrapper][inert]")).toBeNull();
    expect(iframeQueries.queryByRole("dialog", { name: "Sidebar" })).toBeNull();
  });

  it("opens the inspector as a sheet from the header, for tiddlers and the graph", async () => {
    const { iframeQueries, user } = await wiki.open({ tablet: true });
    expect(iframeQueries.queryByText("Properties")).toBeNull();
    expect(iframeQueries.queryByRole("button", { name: "Details panel" })).toBeNull();

    await user.click(iframeQueries.getByRole("button", { name: "Show details" }));
    const details = within(await iframeQueries.findByRole("dialog", { name: "Details" }));
    expect(details.getByText("Properties")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());

    await user.click(iframeQueries.getByRole("button", { name: "Graph view" }));
    await user.click(iframeQueries.getByRole("button", { name: "Show details" }));
    const graph = within(await iframeQueries.findByRole("dialog", { name: "Details" }));
    expect(graph.getByText(/Select a node from the graph/)).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());

    await user.click(iframeQueries.getByRole("button", { name: "Calendar view" }));
    const showDetails = () => iframeQueries.getByRole("button", { name: "Show details" }) as HTMLButtonElement;
    await waitFor(() => expect(showDetails().disabled).toBe(true));
  });
});
