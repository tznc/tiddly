import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import {
  citeAddSource,
  openDesktopPath,
  twPutTiddler,
} from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const BIB = `@article{smith2024, author = {Smith, Jane}, title = {Spaced Repetition at Scale}, journaltitle = {Nature}, date = {2024}, doi = {10.1000/xyz123}}`;
// The smallest valid PDF; the source panel only needs the tiddler to exist.
const PDF = Buffer.from(
  "%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF",
).toString("base64");

it("captures an @key source linked to its PDF, annotations and notes", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const bib = join(
    mkdtempSync(join(tmpdir(), "tiddly-cite-qa-")),
    "library.bib",
  );
  writeFileSync(bib, BIB);
  await openDesktopPath(wiki.rootPath);
  await citeAddSource(bib);
  await twPutTiddler("smith2024.pdf", { type: "application/pdf", text: PDF });
  await twPutTiddler("smith2024.pdf/annotation/20261220120000000", {
    tags: "[[smith2024.pdf]] pdf-annotation",
    "pdf-source": "smith2024.pdf",
    "pdf-page": "3",
    "pdf-quote": "Spacing beats cramming at every scale we tested.",
    "pdf-color": "yellow",
    text: "Key claim",
  });
  await twPutTiddler("smith2024 notes", {
    tags: "[[smith2024.pdf]] Zettel",
    "note-stage": "literature",
    "zettel-source": "smith2024.pdf",
    text: "Summary of the study.",
  });
  await twPutTiddler("Essay", { text: "Spacing works [@smith2024]." });
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();

  // Opening the essay creates the @smith2024 reference tiddler; then open that.
  await user.click(
    await iframeQueries.findByText("All", { selector: "button *" }),
  );
  await user.click(await iframeQueries.findByText("Essay"));
  await user.click(
    await iframeQueries.findByText("All", { selector: "button *" }),
  );
  await user.click(
    await iframeQueries.findByText("@smith2024", {}, { timeout: 15000 }),
  );
  const openButtons = await iframeQueries.findAllByText("Open", {
    selector: "button, button *",
  });
  await user.click(openButtons[openButtons.length - 1]);

  const panel = await waitFor(
    () => {
      const element = iframeBody.querySelector(
        '.tc-tiddler-frame[data-tiddler-title="@smith2024"] .tiddly-cite-source-panel',
      );
      expect(element).toBeTruthy();
      return element as HTMLElement;
    },
    { timeout: 15000 },
  );
  const scoped = within(panel);
  expect(scoped.getByText("smith2024.pdf")).toBeTruthy();
  expect(
    scoped.getByText("Spacing beats cramming at every scale we tested."),
  ).toBeTruthy();
  expect(scoped.getByText("smith2024 notes")).toBeTruthy();
  expect(scoped.getByText("Essay")).toBeTruthy();
  expect(
    scoped.getByRole("button", { name: "Read beside notes" }),
  ).toBeTruthy();
  await captureDocument(iframeDoc, {
    name: "cite-source-links-01-panel",
    expectations: [
      "Under the @smith2024 tiddler a Source panel shows the formatted APA reference and the linked PDF 'smith2024.pdf' with a 'Read beside notes' button.",
      "It lists the PDF's annotation quote 'Spacing beats cramming at every scale we tested.' (p. 3), the literature note 'smith2024 notes', and 'Essay' under notes that cite this source.",
    ],
  });
  wiki.disposeWikiShellIframe();
}, 60000);
