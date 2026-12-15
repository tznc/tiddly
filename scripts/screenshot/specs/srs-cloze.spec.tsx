import { render, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures cloze and definition-list cards in review", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeBody, iframeDoc, iframeQueries, user } = await wiki.open();

  await twPutTiddler("Cell", { text: "The {{c1::mitochondria}} makes {{c2::ATP::a molecule}} for the cell." });
  await twPutTiddler("Energy", { text: "; What does ATP do?\n: Stores energy\n: Releases it when split" });

  const reviewButton = await iframeQueries.findByRole("button", { name: "Review view" });
  await waitFor(() => expect(reviewButton.parentElement?.textContent).toContain("3"));
  await user.click(reviewButton);
  await waitFor(() => expect(iframeBody.querySelector(".tiddly-srs-question")?.textContent).toContain("[...]"));
  await captureDocument(iframeDoc, {
    name: "srs-cloze-01-question",
    expectations: [
      "The card reads 'The [...] makes ATP for the cell.' with '[...]' in bold blue.",
      "No '{{c1::' markup is visible on the card.",
    ],
  });

  await user.keyboard(" ");
  await iframeQueries.findByText("mitochondria", { selector: ".tiddly-cloze-answer" });
  await captureDocument(iframeDoc, {
    name: "srs-cloze-02-answer",
    expectations: [
      "Under the divider the full sentence shows with 'mitochondria' bold on a light blue highlight.",
      "The four grade buttons are visible.",
    ],
  });

  await user.keyboard("3");
  await waitFor(() => expect(iframeBody.querySelector(".tiddly-srs-question")?.textContent).toContain("[a molecule]"));
  await captureDocument(iframeDoc, {
    name: "srs-cloze-03-hint",
    expectations: ["The second cloze card shows its hint: 'The mitochondria makes [a molecule] for the cell.'"],
  });

  await user.keyboard(" ");
  await user.keyboard("3");
  await iframeQueries.findByText("What does ATP do?");
  await user.keyboard(" ");
  await iframeQueries.findByText(/Releases it when split/);
  await captureDocument(iframeDoc, {
    name: "srs-cloze-04-definition-card",
    expectations: [
      "A card asks 'What does ATP do?' from the Energy note.",
      "The answer shows both lines: 'Stores energy' and 'Releases it when split'.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
