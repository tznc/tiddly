import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures creating a tree and fanning out a child card", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByText("Trees", { selector: "button *" }));
  await iframeQueries.findByText("No trees yet. Create one to start fanning out cards.");
  await captureDocument(iframeDoc, {
    name: "tiddly-tree-01-doc-list-empty",
    expectations: [
      "A 'Trees' page with a '+ New tree' button and an empty-state message saying no trees exist yet.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "+ New tree" }));
  await iframeQueries.findByText("+ Add first card");
  await captureDocument(iframeDoc, {
    name: "tiddly-tree-02-board-empty",
    expectations: [
      "A tree board header showing 'Untitled Tree' with a '+ Add first card' button in an otherwise empty column area.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "+ Add first card" }));
  const rootCardEditor = await iframeQueries.findByRole("textbox", { name: "Card text" });
  await user.type(rootCardEditor, "Root idea");
  await user.keyboard("{Control>}{Enter}{/Control}");
  await iframeQueries.findByText("Root idea");

  await user.click(await iframeQueries.findByRole("button", { name: "+ Child" }));
  const childCardEditor = await iframeQueries.findByRole("textbox", { name: "Card text" });
  await user.type(childCardEditor, "Branching detail");
  await user.keyboard("{Control>}{Enter}{/Control}");
  await iframeQueries.findByText("Branching detail");
  await captureDocument(iframeDoc, {
    name: "tiddly-tree-03-board-two-columns",
    expectations: [
      "Two side-by-side columns: the first with a card reading 'Root idea', the second (fanned out to its right) with a card reading 'Branching detail'.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "← Trees" }));
  await iframeQueries.findByText("Untitled Tree");
  await captureDocument(iframeDoc, {
    name: "tiddly-tree-04-doc-list-with-tree",
    expectations: [
      "The 'Trees' doc list showing one entry titled 'Untitled Tree' instead of the earlier empty state.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
