import { render, waitFor } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twGetTiddler, twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

type TwHandle = {
  wiki: {
    getTiddler(t: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(t: unknown): void;
  };
  Tiddler: new (...parts: unknown[]) => unknown;
};

it("captures editing a document's sections in its outline", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, iframeWin, user } =
    await wiki.open();
  await twPutTiddler("Introduction", {
    text: "Why we surveyed.",
    type: "text/x-markdown",
  });
  await twPutTiddler("Methods", {
    text: "How we surveyed.",
    type: "text/x-markdown",
  });
  await twPutTiddler("Field study", {
    text: "Abstract: three sites, one season.",
    type: "text/x-markdown",
    tags: "$:/tags/tiddly/Document",
    list: "Methods Introduction",
  });
  const tw = (iframeWin as unknown as { $tw: TwHandle }).$tw;
  await waitFor(
    () => expect(tw.wiki.getTiddler("Field study")?.fields.list).toBeTruthy(),
    { timeout: 15000 },
  );
  tw.wiki.addTiddler(
    new tw.Tiddler(tw.wiki.getTiddler("$:/StoryList"), {
      list: "[[Field study]]",
    }),
  );

  await waitFor(
    () =>
      expect(
        iframeBody.querySelector(
          '.tc-tiddler-frame[data-tiddler-title="Field study"] ol[aria-label="Sections"]',
        ),
      ).toBeTruthy(),
    { timeout: 15000 },
  );
  await captureDocument(iframeDoc, {
    name: "docs-outline-01-sections",
    expectations: [
      "Under the 'Field study' body text there is a bordered 'Sections' panel listing '1. Methods' then '2. Introduction', each with up, down and remove icon buttons.",
      "Below the list is a text field 'Note title (new or existing)' with an 'Add' button.",
    ],
  });

  await user.click(
    await iframeQueries.findByRole("button", { name: "Move Introduction up" }),
  );
  await user.type(
    iframeQueries.getByRole("textbox", { name: "Add a section" }),
    "Results{Enter}",
  );
  await iframeQueries.findByRole("button", { name: "Results" });
  await waitFor(
    async () =>
      expect((await twGetTiddler("Field study")).list).toBe(
        "Introduction Methods Results",
      ),
    {
      timeout: 15000,
    },
  );
  await waitFor(
    async () =>
      expect((await twGetTiddler("Results")).type).toBe("text/x-markdown"),
    { timeout: 15000 },
  );
  await captureDocument(iframeDoc, {
    name: "docs-outline-02-reordered-and-added",
    expectations: [
      "The Sections panel now lists '1. Introduction', '2. Methods', '3. Results' in that order.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 120000);
