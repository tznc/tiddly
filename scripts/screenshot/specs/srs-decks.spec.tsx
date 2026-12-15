import { render, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures filter decks and the Flashcards tile on Home", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeBody, iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  const tw = (iframeWin as unknown as { $tw: { wiki: { tiddlerExists(title: string): boolean } } }).$tw;
  await twPutTiddler("Spanish", { text: "perro :: dog\ngato :: cat", tags: "Language" } as never);
  await twPutTiddler("Geography", { text: "Capital of France :: Paris" });
  await waitFor(() => expect(tw.wiki.tiddlerExists("Spanish") && tw.wiki.tiddlerExists("Geography")).toBe(true));

  await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
  const tile = await waitFor(() => {
    const element = iframeBody.querySelector(".tiddly-srs-home");
    expect(element?.textContent).toContain("3 due");
    return element as HTMLElement;
  });
  await captureDocument(iframeDoc, {
    name: "srs-decks-01-home-tile",
    expectations: [
      "The Home grid has a 'Flashcards' tile reading '3 due' with a 'Start review' button.",
      "The other Home tiles still render beside it.",
    ],
  });

  await user.click(within(tile).getByRole("button", { name: "Start review" }));
  await user.click(await iframeQueries.findByRole("button", { name: "New deck" }));
  await user.type(await iframeQueries.findByLabelText("Deck name", { selector: "input" }), "Languages");
  await user.type(await iframeQueries.findByLabelText("Filter", { selector: "input" }), "[[tag[[Language]]");
  await iframeQueries.findByText("Matches 2 cards in 1 note");
  await captureDocument(iframeDoc, {
    name: "srs-decks-02-new-deck",
    expectations: [
      "A 'New deck' dialog shows a 'Deck name' field holding 'Languages' and a 'Filter' field holding '[tag[Language]]'.",
      "The dialog says 'Matches 2 cards in 1 note' and has 'Cancel' and 'Save deck' buttons.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "Save deck" }));
  await waitFor(() => expect(iframeBody.querySelector(".tiddly-srs-question")?.textContent).toBe("perro"));
  await captureDocument(iframeDoc, {
    name: "srs-decks-03-deck-selected",
    expectations: [
      "A row of deck chips shows 'All cards 3' and 'Languages 2', with 'Languages' highlighted.",
      "The card asks 'perro' and the header reads '2 due'.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
