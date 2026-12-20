import { join } from "node:path";
import { render, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import {
  citeAddSource,
  openDesktopPath,
  twPutTiddler,
} from "../../../src/lib/api";
import { startFakeZotero } from "../../../tests/fake-zotero";
import { TestWiki, Verifier } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const SMITH = {
  id: "smith2024",
  type: "article-journal",
  title: "Spaced Repetition at Scale",
  author: [{ family: "Smith", given: "Jane" }],
  issued: { "date-parts": [[2024]] },
};

it("captures a Zotero citation that still formats after Zotero closes", async () => {
  const zotero = await startFakeZotero([SMITH]);
  process.env.TIDDLY_ZOTERO_URL = zotero.url;
  render(<App />);
  const wiki = new TestWiki();
  await openDesktopPath(wiki.rootPath);
  await citeAddSource("zotero");
  await twPutTiddler("Reading note", {
    text: "Spacing beats cramming [@smith2024].",
  });
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();

  await user.click(
    await iframeQueries.findByText("All", { selector: "button *" }),
  );
  await user.click(await iframeQueries.findByText("Reading note"));
  await waitFor(
    () => expect(iframeBody.textContent).toContain("(Smith, 2024)"),
    { timeout: 15000 },
  );
  // The reference tiddler comes from Zotero, so the note can still be formatted offline later.
  await waitFor(
    () =>
      expect(
        Verifier.tiddlerContains(
          join(wiki.tiddlersDir, "@smith2024.tid"),
          '"Spaced Repetition at Scale"',
        ),
      ).toBe(true),
    { timeout: 15000 },
  );
  await captureDocument(iframeDoc, {
    name: "cite-zotero-offline-01-online",
    expectations: [
      "The 'Reading note' preview reads 'Spacing beats cramming (Smith, 2024).' in APA style.",
    ],
  });

  await zotero.close();
  // Collapse and expand the note again: its citation renders afresh, with Zotero closed now.
  await user.click(await iframeQueries.findByText("Reading note"));
  await user.click(await iframeQueries.findByText("Reading note"));
  const saved = await waitFor(
    () => {
      const element = iframeBody.querySelector(
        ".tiddly-cite-saved",
      ) as HTMLElement | null;
      expect(element?.textContent).toBe("(Smith, 2024)");
      return element as HTMLElement;
    },
    { timeout: 15000 },
  );
  expect(saved.title).toMatch(/Zotero is not running.*saved copies/);
  await captureDocument(iframeDoc, {
    name: "cite-zotero-offline-02-closed",
    expectations: [
      "With Zotero closed, the note still reads '(Smith, 2024)' instead of '(smith2024?)' or raw '[@smith2024]'.",
    ],
  });

  wiki.disposeWikiShellIframe();
  delete process.env.TIDDLY_ZOTERO_URL;
}, 60000);
