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

it("captures the live document preview of a tiddler built from transclusions", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeWin, user } = await wiki.open();
  await twPutTiddler("Introduction", {
    text: "# Introduction\n\nWhy we surveyed.",
    type: "text/x-markdown",
  });
  await twPutTiddler("Proof", {
    text: "\\section{Proof}\nWe show \\emph{every} square is non-negative.",
    type: "text/x-latex",
  });
  await twPutTiddler("Field study", {
    text: "Abstract: three sites, one season.\n\n{{Introduction}}\n{{Proof}}",
    type: "text/x-markdown",
  });
  const tw = (iframeWin as unknown as { $tw: TwHandle }).$tw;
  await waitFor(
    () =>
      expect(tw.wiki.getTiddler("Field study")?.fields.type).toBe(
        "text/x-markdown",
      ),
    { timeout: 15000 },
  );
  tw.wiki.addTiddler(
    new tw.Tiddler(tw.wiki.getTiddler("$:/StoryList"), {
      list: "[[Field study]]",
    }),
  );

  const frame = await waitFor(
    () => {
      const element = iframeBody.querySelector(
        '.tc-tiddler-frame[data-tiddler-title="Field study"]',
      ) as HTMLElement | null;
      expect(
        element?.querySelector('button[aria-label="Preview"]'),
      ).toBeTruthy();
      return element as HTMLElement;
    },
    { timeout: 15000 },
  );
  await user.click(
    frame.querySelector('button[aria-label="Preview"]') as HTMLButtonElement,
  );
  const preview = await waitFor(
    () => {
      const element = frame.querySelector('iframe[title="Document preview"]');
      expect(element?.getAttribute("srcdoc")).toContain("Why we surveyed.");
      return element as HTMLIFrameElement;
    },
    { timeout: 15000 },
  );
  expect(preview.getAttribute("srcdoc")).toContain("<em>every</em>");
  await captureDocument(iframeDoc, {
    name: "docs-preview-01-transclusions",
    viewport: { width: 1280, height: 1500 },
    expectations: [
      "Under 'Field study' a 'Live preview' frame shows the abstract, then an 'Introduction' heading with 'Why we surveyed.', then a 'Proof' heading from the LaTeX section with 'every' in italics.",
      "The toolbar shows an eye-off (hide preview) icon right after the Export icon.",
    ],
  });

  // An edit inside the wiki (as the editor makes) refreshes the preview.
  tw.wiki.addTiddler(
    new tw.Tiddler(tw.wiki.getTiddler("Introduction"), {
      text: "# Introduction\n\nWhy we surveyed, revised.",
    }),
  );
  await waitFor(
    () => expect(preview.getAttribute("srcdoc")).toContain("revised"),
    { timeout: 15000 },
  );

  await user.click(
    frame.querySelector(
      'button[aria-label="Hide preview"]',
    ) as HTMLButtonElement,
  );
  await waitFor(() =>
    expect(frame.querySelector('iframe[title="Document preview"]')).toBeNull(),
  );

  wiki.disposeWikiShellIframe();
}, 120000);
