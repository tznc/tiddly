import { render, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures reviewing flashcards from the Review view", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();

  await twPutTiddler("Geography", { text: "Capital of France :: Paris\nCapital of Japan :: ''Tokyo''" });
  await twPutTiddler("Mitochondria", { text: "The ''powerhouse'' of the cell: makes ATP.", flashcard: "yes" });

  const reviewButton = await iframeQueries.findByRole("button", { name: "Review view" });
  await waitFor(() => expect(reviewButton.parentElement?.textContent).toContain("3"));
  await user.click(reviewButton);
  await iframeQueries.findByText("Capital of France");
  await captureDocument(iframeDoc, {
    name: "srs-review-01-question",
    expectations: [
      "The sidebar shows a 'Review' entry with a badge reading 3, and the Review page is open.",
      "A card shows the question 'Capital of France' with a '3 due' badge above it and no answer.",
      "A 'Show answer (Space)' button sits under the card.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: /Show answer/ }));
  await iframeQueries.findByText("Paris");
  await captureDocument(iframeDoc, {
    name: "srs-review-02-answer",
    expectations: [
      "The answer 'Paris' appears under the question, below a divider line.",
      "Four grade buttons in a row read Again, Hard, Good and Easy, each with an interval and its key 1–4.",
      "A 'From Geography (O)' link names the source note.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: /^Good/ }));
  await iframeQueries.findByText("Capital of Japan");
  await user.keyboard(" ");
  await iframeQueries.findByText("Tokyo");
  await captureDocument(iframeDoc, {
    name: "srs-review-03-keyboard-and-wikitext",
    expectations: [
      "The second card 'Capital of Japan' is showing with its answer revealed by the Space key.",
      "The answer 'Tokyo' is rendered bold (wikitext ''Tokyo'').",
      "The header reads '2 due' and '1 reviewed'.",
    ],
  });

  await user.keyboard("3");
  await iframeQueries.findByText("Mitochondria");
  await user.keyboard(" ");
  await user.keyboard("4");
  await iframeQueries.findByText("All caught up");
  await captureDocument(iframeDoc, {
    name: "srs-review-04-caught-up",
    expectations: [
      "An 'All caught up' card says 'You reviewed 3 cards.' and explains the 'question :: answer' syntax.",
      "A 'Check again' button is visible.",
      "The sidebar 'Review' entry no longer shows a due-count badge.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
