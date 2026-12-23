import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { openNote, TestWiki, waitForTiddlerSynced } from "../test-utils";

describe("trees as notes", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openWiki = async () => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    const frame = async (title: string) =>
      within(
        await waitFor(() => {
          const element = session.iframeBody.querySelector<HTMLElement>(`[data-tiddler-title="${title}"]`);
          if (!element) throw new Error(`${title} is not open`);
          return element;
        }),
      );
    return { ...session, frame };
  };

  it("creates a tree from the New… menu and opens its board with a title and toolbar", async () => {
    const { frame, iframeQueries, iframeWin, user } = await openWiki();
    await user.click(await iframeQueries.findByRole("button", { name: "New…" }));
    await user.click(await iframeQueries.findByRole("menuitem", { name: "Tree" }));
    const tree = await frame("Untitled Tree");
    expect(await tree.findByRole("button", { name: "+ Add first card" })).toBeTruthy();
    expect(await tree.findByTitle("Move to trash")).toBeTruthy();
    const title = tree.getByText("Untitled Tree", { selector: ".tc-title" });
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(title));
  });

  it("opens each tree's own board from the Trees page, and several side by side", async () => {
    const { frame, iframeQueries, iframeWin, user } = await openWiki();
    for (const name of ["Alpha", "Beta"]) {
      await twPutTiddler(name, { tags: "$:/tags/TreeRoot", text: "" });
      await twPutTiddler(`${name}/Card 1`, {
        text: `card of ${name}`,
        "tree-root": name,
        "tree-parent": name,
        "tree-order": "1000",
      });
    }
    await waitForTiddlerSynced(iframeWin, "Beta/Card 1");
    const { $tw } = iframeWin as unknown as {
      $tw: { wiki: { addTiddler(fields: Record<string, unknown>): void } };
    };
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["$:/plugins/tiddly-tree/ui/TreeView"] });
    await user.click(await iframeQueries.findByRole("button", { name: "Alpha" }));
    expect(await (await frame("Alpha")).findByText("card of Alpha")).toBeTruthy();

    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["Alpha", "Beta"] });
    expect(await (await frame("Beta")).findByText("card of Beta")).toBeTruthy();
    expect((await frame("Alpha")).queryByText("card of Beta")).toBeNull();
  });

  it("shows a tree's own text above its board, and its title once", async () => {
    const { frame, iframeWin } = await openWiki();
    await twPutTiddler("Plan", { tags: "$:/tags/TreeRoot", text: "Why we do this" });
    await twPutTiddler("Bare", { tags: "$:/tags/TreeRoot", text: "" });
    await waitForTiddlerSynced(iframeWin, "Bare");
    openNote(iframeWin, "Plan");
    const plan = await frame("Plan");
    const text = await plan.findByText("Why we do this");
    const board = await plan.findByRole("button", { name: "+ Add first card" });
    expect(text.compareDocumentPosition(board)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(plan.getAllByText("Plan")).toHaveLength(1);

    openNote(iframeWin, "Bare");
    const bare = await frame("Bare");
    const bareBoard = await bare.findByRole("button", { name: "+ Add first card" });
    expect(bareBoard.closest("[data-tiddler-title]")?.querySelector(".ProseMirror")).toBeNull();
  });
});
