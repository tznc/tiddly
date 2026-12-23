import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { openFromAll, TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

const openTreesPageAsOldLink = (iframeWin: Window): void => {
  const { $tw } = iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: unknown): void } } };
  $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["$:/plugins/tiddly-tree/ui/TreeView"] });
};

it("captures creating a tree and fanning out a child card", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();

  openTreesPageAsOldLink(iframeWin);
  await iframeQueries.findByText("No trees yet. Create one to start fanning out cards.");
  await captureDocument(iframeDoc, {
    name: "tiddly-tree-01-doc-list-empty",
    expectations: ["A 'Trees' page with a '+ New tree' button and an empty-state message saying no trees exist yet."],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "+ New tree" }));
  await iframeQueries.findByText("Untitled Tree", { selector: ".tc-title" });
  await iframeQueries.findByText("+ Add first card");
  await captureDocument(iframeDoc, {
    name: "tiddly-tree-02-board-empty",
    expectations: [
      "A note titled 'Untitled Tree' with its toolbar and, below, a tree board with a '+ Add first card' button in an otherwise empty column area.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "+ Add first card" }));
  const rootCardEditor = await iframeQueries.findByRole("textbox", { name: "Card text" });
  await user.type(rootCardEditor, "Root idea");
  await user.keyboard("{Escape}");
  await iframeQueries.findByText("Root idea");

  const addChildHiddenWithoutLayout = await iframeQueries.findByLabelText("Add child card");
  addChildHiddenWithoutLayout.focus();
  await user.keyboard("{Enter}");
  const childCardEditor = await iframeQueries.findByRole("textbox", { name: "Card text" });
  await user.type(childCardEditor, "Branching detail");
  await user.keyboard("{Escape}");
  await iframeQueries.findByText("Branching detail");
  await captureDocument(iframeDoc, {
    name: "tiddly-tree-03-board-two-columns",
    expectations: [
      "Two side-by-side columns: the first with a card reading 'Root idea', the second (fanned out to its right) with a card reading 'Branching detail'.",
    ],
  });

  openTreesPageAsOldLink(iframeWin);
  await iframeQueries.findByRole("button", { name: "Untitled Tree" });
  await captureDocument(iframeDoc, {
    name: "tiddly-tree-04-doc-list-with-tree",
    expectations: ["The 'Trees' doc list showing one entry titled 'Untitled Tree' instead of the earlier empty state."],
  });

  wiki.disposeWikiShellIframe();
}, 60000);

it("captures a 4-level-deep tree with 3 cards per level fanned out", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();

  const rootTitle = "Deep Tree";
  await twPutTiddler(rootTitle, { text: "", tags: "$:/tags/TreeRoot" });

  const cards: Array<{ title: string; text: string; parent: string; order: number }> = [
    { title: `${rootTitle}/L1 A`, text: "L1 Card A", parent: rootTitle, order: 1000 },
    { title: `${rootTitle}/L1 B`, text: "L1 Card B", parent: rootTitle, order: 2000 },
    { title: `${rootTitle}/L1 C`, text: "L1 Card C", parent: rootTitle, order: 3000 },
    { title: `${rootTitle}/L2 A`, text: "L2 Card A", parent: `${rootTitle}/L1 A`, order: 1000 },
    { title: `${rootTitle}/L2 B`, text: "L2 Card B", parent: `${rootTitle}/L1 A`, order: 2000 },
    { title: `${rootTitle}/L2 C`, text: "L2 Card C", parent: `${rootTitle}/L1 A`, order: 3000 },
    { title: `${rootTitle}/L3 A`, text: "L3 Card A", parent: `${rootTitle}/L2 A`, order: 1000 },
    { title: `${rootTitle}/L3 B`, text: "L3 Card B", parent: `${rootTitle}/L2 A`, order: 2000 },
    { title: `${rootTitle}/L3 C`, text: "L3 Card C", parent: `${rootTitle}/L2 A`, order: 3000 },
    { title: `${rootTitle}/L4 A`, text: "L4 Card A", parent: `${rootTitle}/L3 A`, order: 1000 },
    { title: `${rootTitle}/L4 B`, text: "L4 Card B", parent: `${rootTitle}/L3 A`, order: 2000 },
    { title: `${rootTitle}/L4 C`, text: "L4 Card C", parent: `${rootTitle}/L3 A`, order: 3000 },
  ];
  for (const c of cards) {
    await twPutTiddler(c.title, {
      text: c.text,
      type: "text/vnd.tiddlywiki",
      "tree-root": rootTitle,
      "tree-parent": c.parent,
      "tree-order": String(c.order),
    });
  }
  await waitForTiddlerSynced(iframeWin, `${rootTitle}/L4 C`);

  await openFromAll(iframeQueries, user, rootTitle);
  await iframeQueries.findByText("L1 Card A");

  await user.click(await iframeQueries.findByText("L1 Card A"));
  await iframeQueries.findByText("L2 Card A");
  await user.click(await iframeQueries.findByText("L2 Card A"));
  await iframeQueries.findByText("L3 Card A");
  await user.click(await iframeQueries.findByText("L3 Card A"));
  await iframeQueries.findByText("L4 Card A");

  await captureDocument(iframeDoc, {
    name: "tiddly-tree-05-four-levels-deep",
    viewport: { width: 1800, height: 900 },
    expectations: [
      "Four side-by-side columns fanning out left to right (L1, L2, L3, L4), each column showing exactly 3 cards.",
      "The selected spine card in each of the first three columns is 'L1 Card A', 'L2 Card A', and 'L3 Card A' respectively, each visually highlighted as selected.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
