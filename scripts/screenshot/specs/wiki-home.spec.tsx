import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures the wiki home page on a freshly opened wiki", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries } = await wiki.open();

  // wiki.open() only waits for the static sidebar (Home/Settings) -- wait for the
  // real disk-backed GettingStarted body to sync in before capturing, not the
  // template's baked-in shadow content.
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");

  await captureDocument(iframeDoc, {
    name: "wiki-home-01-default",
    expectations: [
      "The sidebar lists Home, Inbox, Journal, All, Trash, and Settings buttons, with no Archive button.",
      "The main content area shows the GettingStarted tiddler's welcome text on the freshly seeded wiki.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
