import { render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

describe("shell on a phone", () => {
  let wiki: TestWiki;

  beforeEach(() => {
    render(<App />);
    wiki = new TestWiki();
  });
  afterEach(() => wiki.disposeWikiShellIframe());

  it("keeps the sidebar in a drawer that closes on navigation, not on expanding a tag", async () => {
    const { iframeQueries, iframeWin, user } = await wiki.open({ phone: true });
    const tw = (iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: Record<string, string>): void } } }).$tw;
    tw.wiki.addTiddler({ title: "Tagged", text: "tagged body", tags: "area/garden" });
    expect(iframeQueries.queryByText("Settings")).toBeNull();

    await user.click(iframeQueries.getByRole("button", { name: "Open sidebar" }));
    const drawer = within(await iframeQueries.findByRole("dialog", { name: "Sidebar" }));

    const tagRow = (await drawer.findByText("area")).parentElement!;
    await user.click(within(tagRow).getByRole("button"));
    expect(await drawer.findByText("area/garden")).toBeTruthy();

    await user.click(drawer.getByText("All", { selector: "button *" }));
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());
    expect(await iframeQueries.findByPlaceholderText("Filter by title…")).toBeTruthy();
  });

  it("shows a tiddler's details in a sheet opened from its More menu", async () => {
    const { iframeBody, iframeQueries, user } = await wiki.open({ phone: true });
    expect(iframeQueries.queryByText("Properties")).toBeNull();

    await user.click(await iframeQueries.findByTitle("More actions", { selector: "button" }));
    await user.click(await iframeQueries.findByRole("menuitem", { name: "Details" }));
    const sheet = within(await iframeQueries.findByRole("dialog", { name: "Details" }));
    expect(sheet.getByText("Properties")).toBeTruthy();
    expect(sheet.getAllByText("GettingStarted").length).toBeGreaterThan(0);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(within(iframeBody).queryByRole("dialog")).toBeNull());
  });

  it("keeps both side panes in the page on desktop", async () => {
    const { iframeQueries } = await wiki.open();
    expect(iframeQueries.getByText("Settings")).toBeTruthy();
    expect(await iframeQueries.findByText("Properties")).toBeTruthy();
    expect(iframeQueries.queryByRole("button", { name: "Open sidebar" })).toBeNull();
  });
});
