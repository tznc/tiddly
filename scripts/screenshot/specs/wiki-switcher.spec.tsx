import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures the wiki switcher chevron closed and rotated open", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");
  const switcher = iframeDoc.querySelector(".tb-title") as HTMLButtonElement;
  await captureDocument(iframeDoc, {
    name: "wiki-switcher-01-closed",
    expectations: [
      "At the top left, the wiki name is followed by a small down-pointing chevron icon (no '▾' character).",
    ],
  });
  await user.click(switcher);
  await iframeQueries.findByRole("menu", { name: "Wiki selector" });
  await captureDocument(iframeDoc, {
    name: "wiki-switcher-02-open",
    expectations: ["The wiki selector menu is open below the name, and the chevron next to the name now points up."],
  });
  wiki.disposeWikiShellIframe();
}, 60000);
