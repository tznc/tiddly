import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { TestWiki, togglePreview, waitForTiddlerSynced } from "../test-utils";

type LiveWiki = {
  $tw: {
    wiki: { addTiddler(tiddler: unknown): void };
    Tiddler: new (...parts: unknown[]) => unknown;
  };
};

async function seedNote(iframeWin: Window, title: string, text: string, tags?: string): Promise<void> {
  await twPutTiddler(title, { text, ...(tags ? { tags } : {}) });
  const { $tw } = iframeWin as unknown as LiveWiki;
  $tw.wiki.addTiddler(new $tw.Tiddler({ title, type: "text/vnd.tiddlywiki", text, ...(tags ? { tags } : {}) }));
}

describe("all integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("lists notes as collapsible rows, lazy-loads body on expand, and filters by title", async () => {
    render(<App />);
    wiki = new TestWiki();

    const { iframeQueries, iframeWin, user } = await wiki.open();
    await seedNote(iframeWin, "All View Note A", "alpha");
    await seedNote(iframeWin, "All View Note B", "beta", "project");
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));

    await iframeQueries.findByText("All View Note A");
    await iframeQueries.findByText("All View Note B");

    expect(iframeQueries.queryByText("alpha")).toBeNull();

    await togglePreview(iframeQueries, user, "All View Note A");
    await iframeQueries.findByText("alpha", {}, { timeout: 5000 });

    const filterInput = await iframeQueries.findByPlaceholderText("Filter by title…");
    await user.type(filterInput, "Note B");
    await iframeQueries.findByText("All View Note B");
    expect(iframeQueries.queryByText("All View Note A")).toBeNull();
  });

  it("does not rewrite a note whose row is expanded", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Untouched", { text: "alpha" });
    await waitForTiddlerSynced(iframeWin, "Untouched");
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
    await iframeQueries.findByRole("button", { name: "Untouched" });
    const { $tw } = iframeWin as unknown as { $tw: { wiki: { getChangeCount(title: string): number } } };
    const changes = $tw.wiki.getChangeCount("Untouched");

    await togglePreview(iframeQueries, user, "Untouched");
    await iframeQueries.findByText("alpha", {}, { timeout: 5000 });
    expect($tw.wiki.getChangeCount("Untouched")).toBe(changes);
  });

  it("shows what kind of note each one is, and lists trees by the name of their kind", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Plain", { text: "alpha" });
    await twPutTiddler("Atlas", { tags: "$:/tags/Canvas", type: "application/json", text: '{"Plain":"1,2"}' } as never);
    await twPutTiddler("Plan", { tags: "$:/tags/TreeRoot Work" });
    await waitForTiddlerSynced(iframeWin, "Plan");
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));

    const row = (name: RegExp) => iframeQueries.findByRole("button", { name });
    await row(/^Plain$/);
    const tree = await row(/^Plan$/);
    expect(tree.parentElement?.textContent).toMatch(/^Plan ?Work ?Tree$/);
    const canvas = await row(/^Atlas$/);
    expect(canvas.parentElement?.textContent).toMatch(/^Atlas ?Canvas$/);
    await togglePreview(iframeQueries, user, "Atlas");
    const body = canvas.parentElement?.parentElement as HTMLElement;
    await waitFor(() => expect(within(body).getByRole("button", { name: "Open" })).toBeTruthy());
    expect(within(body).queryByText(/1,2/)).toBeNull();

    await user.click(iframeQueries.getByRole("button", { name: "Tree" }));
    await waitFor(() => expect(iframeQueries.queryByText("Atlas")).toBeNull());
    await row(/^Plan$/);
  });

  it("shows the chosen tag chips as pressed, and clears all filters at once", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();
    await seedNote(iframeWin, "Chip Note A", "alpha", "project");
    await seedNote(iframeWin, "Chip Note B", "beta");
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));

    const chip = await iframeQueries.findByRole("button", { name: "project", pressed: false });
    expect(iframeQueries.getByText("Tags:")).toBeTruthy();
    expect(iframeQueries.queryByRole("button", { name: "Clear filters" })).toBeNull();

    await user.click(chip);
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(iframeQueries.queryByText("Chip Note B")).toBeNull();

    const filterInput = iframeQueries.getByPlaceholderText("Filter by title…") as HTMLInputElement;
    await user.type(filterInput, "Note");
    await user.click(iframeQueries.getByRole("button", { name: "Clear filters" }));
    await iframeQueries.findByText("Chip Note B");
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    expect(filterInput.value).toBe("");
  });

  it("lets a long title and tag take their own direction, so they are cut at their end", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();
    await seedNote(iframeWin, "שלום עולם", "alpha", "עבודה");
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));

    expect((await iframeQueries.findByRole("button", { name: "שלום עולם" })).getAttribute("dir")).toBe("auto");
    expect(iframeQueries.getByTitle("עבודה").getAttribute("dir")).toBe("auto");
    expect(iframeQueries.getByRole("button", { name: "עבודה" }).getAttribute("dir")).toBe("auto");
  });
});
