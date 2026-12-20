import { join } from "node:path";
import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import App from "../../../src/App";
import { openDesktopPath } from "../../../src/lib/api";
import { type FakeZotero, startFakeZotero } from "../../../tests/fake-zotero";
import { TestWiki, Verifier } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const LIBRARY = [
  {
    id: "smith2024",
    type: "article-journal",
    title: "Spaced Repetition at Scale",
    author: [{ family: "Smith", given: "Jane" }],
    issued: { "date-parts": [[2024]] },
  },
];

let zotero: FakeZotero;

beforeEach(async () => {
  zotero = await startFakeZotero(LIBRARY);
  process.env.TIDDLY_ZOTERO_URL = zotero.url;
});

afterEach(async () => {
  delete process.env.TIDDLY_ZOTERO_URL;
  await zotero.close();
});

it("captures citing a Zotero source from the editor with [@", async () => {
  render(<App />);
  const wiki = new TestWiki();
  await openDesktopPath(wiki.rootPath);
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();

  await user.click(
    await iframeQueries.findByRole("button", { name: "New note" }),
  );
  const editor = await waitFor(
    () => {
      const element = iframeBody.querySelector(
        ".ProseMirror",
      ) as HTMLElement | null;
      expect(element).toBeTruthy();
      return element as HTMLElement;
    },
    { timeout: 15000 },
  );
  await user.click(editor);
  // userEvent reads "[" as a key descriptor, so "[[" types one bracket.
  await user.keyboard("Spacing helps [[@");
  const enable = await iframeQueries.findByText("Use Zotero on this computer");
  await captureDocument(iframeDoc, {
    name: "cite-picker-01-enable-zotero",
    expectations: [
      "A small menu under the cursor offers 'Use Zotero on this computer'.",
      "The note text ends with 'Spacing helps [@'.",
    ],
  });

  await user.click(enable);
  await user.keyboard("spa");
  await iframeQueries.findByText("Smith 2024 · Spaced Repetition at Scale");
  expect(editor.textContent).toBe("Spacing helps [@spa");
  await captureDocument(iframeDoc, {
    name: "cite-picker-02-search",
    expectations: [
      "The menu lists 'Smith 2024 · Spaced Repetition at Scale' found in Zotero, highlighted as the first row.",
      "Below the results are 'Pick in Zotero…' and 'Citation settings…'.",
    ],
  });

  await user.keyboard("{Enter}");
  await waitFor(() =>
    expect(editor.textContent).toBe("Spacing helps [@smith2024]"),
  );
  await waitFor(() =>
    expect(iframeDoc.querySelector(".tiddly-citation-picker")).toBeNull(),
  );
  await waitFor(
    () => {
      const saved = wiki
        .listTidBasenames()
        .some((name) =>
          Verifier.tiddlerContains(
            join(wiki.tiddlersDir, name),
            "[@smith2024]",
          ),
        );
      expect(saved).toBe(true);
    },
    { timeout: 10000 },
  );
  await captureDocument(iframeDoc, {
    name: "cite-picker-03-inserted",
    expectations: [
      "The note reads 'Spacing helps [@smith2024]' and the menu is closed.",
    ],
  });
  wiki.disposeWikiShellIframe();
}, 60000);
