import { render, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures the app's icons", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  await twPutTiddler("IconCheck", { text: "A note to show the toolbar icons." });
  type Tw = {
    wiki: { getTiddler(t: string): unknown; addTiddler(t: unknown): void };
    Tiddler: new (...f: unknown[]) => unknown;
  };
  const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
  await waitFor(() => expect(tw.wiki.getTiddler("IconCheck")).toBeTruthy(), { timeout: 15000 });
  tw.wiki.addTiddler(new tw.Tiddler(tw.wiki.getTiddler("$:/StoryList"), { list: "IconCheck" }));

  await iframeQueries.findByText("A note to show the toolbar icons.");
  await captureDocument(iframeDoc, {
    name: "lucide-icons-01-story",
    expectations: ["The sidebar, river toolbar and inspector tabs draw thin-stroke lucide icons."],
  });

  await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
  await iframeQueries.findByText("Edit tiles");
  await captureDocument(iframeDoc, {
    name: "lucide-icons-02-home",
    expectations: ["The Home view's Edit tiles button shows a lucide dashboard icon before its label."],
  });

  await user.click(await iframeQueries.findByLabelText("Workflows view"));
  await user.click(await iframeQueries.findByRole("button", { name: "+ New workflow" }));
  await user.click(await iframeQueries.findByRole("button", { name: "+ Add action" }));
  await iframeQueries.findByRole("button", { name: "Move up" });
  await captureDocument(iframeDoc, {
    name: "lucide-icons-03-new-workflow",
    expectations: ["The action row's up and down arrows are about as tall as the 'Remove' text beside them."],
  });

  wiki.disposeWikiShellIframe();
}, 90000);
