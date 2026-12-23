import path from "node:path";
import { render, waitFor } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki, Verifier, WITHOUT_TRASH } from "../../../tests/test-utils";
import { twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

it("captures deleting a tiddler through the real UI", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open(WITHOUT_TRASH);
  await twPutTiddler("ToDelete", { text: "some content to delete" });

  await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
  await iframeQueries.findByText("ToDelete");
  await captureDocument(iframeDoc, {
    name: "delete-tiddler-01-before",
    expectations: ["The All-tiddlers list shows an entry titled 'ToDelete'."],
  });

  await user.click(await iframeQueries.findByText("ToDelete"));
  await user.click(await iframeQueries.findByRole("button", { name: "Open" }));
  await user.click(await iframeQueries.findByTitle("More actions", { selector: "button" }));
  await user.click(await iframeQueries.findByTitle("Delete this tiddler", { selector: "button" }));
  await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
  await waitFor(() => expect(iframeQueries.queryByText("ToDelete")).toBeNull());
  await captureDocument(iframeDoc, {
    name: "delete-tiddler-02-after",
    expectations: ["The 'ToDelete' entry no longer appears in the All-tiddlers list."],
  });

  await waitFor(() => {
    const onDisk = wiki
      .listTidBasenames()
      .some((basename) => Verifier.tiddlerContains(path.join(wiki.tiddlersDir, basename), "some content to delete"));
    expect(onDisk).toBeFalsy();
  });

  wiki.disposeWikiShellIframe();
}, 60000);
