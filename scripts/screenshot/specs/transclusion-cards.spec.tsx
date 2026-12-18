import { render, waitFor } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

type TwHandle = {
  wiki: {
    getTiddler(t: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(t: unknown): void;
  };
  Tiddler: new (...parts: unknown[]) => unknown;
};

it("captures block transclusions as folded, expandable cards in the editor", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeWin, iframeQueries, user } =
    await wiki.open();
  await twPutTiddler("Introduction", {
    text: "# Introduction\n\nWhy we surveyed three coastal sites over one season, and what we expected to find there.",
    type: "text/x-markdown",
  });
  await twPutTiddler("Proof", {
    text: "\\section{Proof}\nWe show \\emph{every} square is non-negative.",
    type: "text/x-latex",
  });
  await twPutTiddler("Field study", {
    text: "Abstract: three sites, one season.\n\n{{Introduction}}\n\n{{Proof}}\n\n{{Appendix}}",
  });
  const tw = (iframeWin as unknown as { $tw: TwHandle }).$tw;
  await waitFor(() => expect(tw.wiki.getTiddler("Field study")).toBeTruthy(), {
    timeout: 15000,
  });
  tw.wiki.addTiddler(
    new tw.Tiddler(tw.wiki.getTiddler("$:/StoryList"), {
      list: "[[Field study]]",
    }),
  );

  await waitFor(
    () =>
      expect(
        iframeBody.querySelectorAll(
          '.tc-tiddler-frame[data-tiddler-title="Field study"] [data-block="transcludeBlock"]',
        ),
      ).toHaveLength(3),
    { timeout: 15000 },
  );
  await iframeQueries.findByText("Missing tiddler");
  await captureDocument(iframeDoc, {
    name: "transclusion-cards-01-folded",
    expectations: [
      "Below the abstract are three one-line cards, each with a grip handle, a chevron, the title and a pencil button: 'Introduction' (Markdown badge and a snippet of its text), 'Proof' (LaTeX badge), 'Appendix' marked 'Missing tiddler'.",
      "No card shows its full content.",
    ],
  });

  await user.click(
    await iframeQueries.findByRole("button", { name: "Expand Introduction" }),
  );
  await iframeQueries.findByRole("button", { name: "Fold Introduction" });
  await captureDocument(iframeDoc, {
    name: "transclusion-cards-02-expanded",
    expectations: [
      "The Introduction card is open, showing the rendered heading 'Introduction' and its paragraph; the other two cards stay folded.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 120000);
