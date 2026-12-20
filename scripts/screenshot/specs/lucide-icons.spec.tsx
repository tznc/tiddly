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
    expectations: [
      "The sidebar, river toolbar and inspector tabs draw thin-stroke lucide icons.",
      "The tiddler toolbar icons (edit, close, more) are stroke outlines, not filled shapes.",
    ],
  });

  await user.click(await iframeQueries.findByTitle("More actions", { selector: "button" }));
  await captureDocument(iframeDoc, {
    name: "lucide-icons-02-more-actions",
    expectations: ["Each entry in the More actions menu has a lucide stroke icon beside its caption."],
  });

  await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
  await iframeQueries.findByText("Customize");
  await captureDocument(iframeDoc, {
    name: "lucide-icons-03-home",
    expectations: ["The Home view's Customize button shows a lucide settings cog before its label."],
  });

  wiki.disposeWikiShellIframe();
}, 90000);
