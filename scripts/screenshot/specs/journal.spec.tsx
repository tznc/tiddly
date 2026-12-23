import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler } from "../../../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures the journal page", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  await twPutTiddler("21st December 2025", { tags: "Journal", text: "Walked by the canal before work." });
  await twPutTiddler("19th December 2025", { tags: "Journal", text: "Fixed the leaking tap, finally." });
  await waitForTiddlerSynced(iframeWin, "19th December 2025");

  await user.click(await iframeQueries.findByText("Journal", { selector: "button *" }));
  await iframeQueries.findByText("Fixed the leaking tap, finally.");
  await captureDocument(iframeDoc, {
    name: "journal-01",
    expectations: [
      "Journal is highlighted in the sidebar and the page starts with today's empty entry.",
      "The entries of December 21 and December 19, 2025 follow, each under its date in words.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
