import fs from "node:fs";
import path from "node:path";
import { render, waitFor } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

const PHONE = { width: 390, height: 844 };

type TwHandle = {
  wiki: {
    getTiddler(t: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(t: unknown): void;
  };
  Tiddler: new (...parts: unknown[]) => unknown;
};

it("captures exporting a tiddler through the tiddly-docs export dialog", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, iframeWin, user } =
    await wiki.open();
  await twPutTiddler("Field report", {
    text: "# Field report\n\nThe survey covered *three* sites.",
    type: "text/x-markdown",
  });
  const tw = (iframeWin as unknown as { $tw: TwHandle }).$tw;
  await waitFor(
    () =>
      expect(tw.wiki.getTiddler("Field report")?.fields.type).toBe(
        "text/x-markdown",
      ),
    { timeout: 15000 },
  );
  tw.wiki.addTiddler(
    new tw.Tiddler(tw.wiki.getTiddler("$:/StoryList"), {
      list: "[[Field report]]",
    }),
  );
  const frame = await waitFor(
    () => {
      const element = iframeBody.querySelector(
        '.tc-tiddler-frame[data-tiddler-title="Field report"]',
      ) as HTMLElement | null;
      expect(element).toBeTruthy();
      return element as HTMLElement;
    },
    { timeout: 15000 },
  );

  const exportButton = await waitFor(() => {
    const button = frame.querySelector(
      'button[title^="Export"]',
    ) as HTMLButtonElement | null;
    expect(button).toBeTruthy();
    return button as HTMLButtonElement;
  });
  await user.click(exportButton);
  await iframeQueries.findByText(/Export · Field report/);
  await iframeQueries.findByRole("button", { name: "PDF", pressed: true });
  await captureDocument(iframeDoc, {
    name: "docs-export-01-dialog",
    expectations: [
      "A dialog titled 'Export · Field report' lists format buttons (PDF, Word (DOCX), HTML, LaTeX, Markdown, Typst, OpenDocument (ODT), EPUB) with PDF visibly selected and the others not.",
      "Under 'Save to' there are two radio options: the wiki's exports folder (with its path) selected, and 'Choose a folder…'.",
      "The footer has an 'Export 1 file' button.",
    ],
  });
  await captureDocument(iframeDoc, {
    name: "docs-export-02-dialog-phone",
    viewport: PHONE,
    expectations: [
      "At phone width the dialog fits the screen with no horizontal overflow; the format buttons wrap onto several rows.",
      "The long exports folder path wraps instead of running off the edge.",
    ],
  });

  await user.click(
    iframeQueries.getByRole("button", { name: "HTML", pressed: false }),
  );
  await user.click(
    iframeQueries.getByRole("button", { name: "Export 2 files" }),
  );
  const exportsDir = path.join(path.dirname(wiki.tiddlersDir), "exports");
  await iframeQueries.findByText(
    path.join(exportsDir, "Field report.pdf"),
    {},
    { timeout: 30000 },
  );
  await iframeQueries.findByText(path.join(exportsDir, "Field report.html"));
  expect(
    fs
      .readFileSync(path.join(exportsDir, "Field report.pdf"))
      .subarray(0, 5)
      .toString(),
  ).toBe("%PDF-");
  expect(
    fs.readFileSync(path.join(exportsDir, "Field report.html"), "utf8"),
  ).toContain("<em>three</em>");
  await captureDocument(iframeDoc, {
    name: "docs-export-03-results",
    expectations: [
      "Below the options, two rows with green check icons list the written files: …/exports/Field report.pdf and …/exports/Field report.html.",
      "The footer shows an 'Open folder' button next to 'Export 2 files'.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 120000);
