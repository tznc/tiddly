import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { captureDocument } from "../capture";

it("captures finding a note in the graph and reading its links", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await twPutTiddler("Gamma", { text: "A leaf." });
  await twPutTiddler("Alpha", { text: "Links to [[Gamma]].", tags: "project" });
  await twPutTiddler("Beta", { text: "Links to [[Alpha]]." });
  await twReloadWikiStore();

  await user.click(await iframeQueries.findByText("Graph", { selector: "button *" }));
  await iframeQueries.findByText("Most linked");
  await captureDocument(iframeDoc, {
    name: "graph-01-overview",
    expectations: [
      "The Overview tab counts the notes, links and tags, and lists Alpha first under Most linked.",
      "The page has no boxed card or second heading; the counts sit in its top left corner.",
    ],
  });

  await user.type(await iframeQueries.findByRole("combobox", { name: "Find a note" }), "alpha{Enter}");
  await iframeQueries.findByText("Linked from");
  await captureDocument(iframeDoc, {
    name: "graph-02-details",
    expectations: [
      "The Details tab shows Alpha with an Open note button.",
      "Gamma is under Links to, and Beta is under Linked from.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
