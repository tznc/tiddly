import { render, waitFor } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

const openTiddler = (iframeWin: Window, title: string): void => {
  const tw = (
    iframeWin as unknown as {
      $tw: {
        wiki: { getTiddler(t: string): { fields: Record<string, unknown> } | undefined; addTiddler(t: unknown): void };
        Tiddler: new (...parts: unknown[]) => unknown;
      };
    }
  ).$tw;
  const existing = tw.wiki.getTiddler("$:/StoryList");
  tw.wiki.addTiddler(new tw.Tiddler(existing, { list: `[[${title}]]` }));
};

it("captures the wikitext block editor rendering a raw HTML block and swapping to edit mode", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const htmlSource = '<div class="callout">Hello from raw HTML</div>';

  const { iframeDoc, iframeBody, iframeQueries, iframeWin } = await wiki.open();
  await twPutTiddler("Html Block Note", { text: htmlSource, type: "text/vnd.tiddlywiki" });

  await waitFor(
    () => {
      const tw = (
        iframeWin as unknown as {
          $tw: { wiki: { getTiddler(t: string): { fields?: Record<string, unknown> } | undefined } };
        }
      ).$tw;
      expect(tw.wiki.getTiddler("Html Block Note")?.fields?.text).toBe(htmlSource);
    },
    { timeout: 15000 },
  );
  openTiddler(iframeWin, "Html Block Note");

  const calloutDiv = await waitFor(
    () => {
      const frame = iframeBody.querySelector(
        '.tc-tiddler-frame[data-tiddler-title="Html Block Note"]',
      ) as HTMLElement | null;
      const div = frame?.querySelector<HTMLElement>('div[class~="callout"]');
      expect(div).toBeTruthy();
      return div as HTMLElement;
    },
    { timeout: 15000 },
  );
  expect(calloutDiv.textContent).toContain("Hello from raw HTML");

  await captureDocument(iframeDoc, {
    name: "notion-block-editor-01-html-block-view-mode",
    expectations: [
      "The tiddler body shows a rendered HTML callout box reading 'Hello from raw HTML', not raw '<div class=...' markup text.",
      "There is no textarea or raw-source input visible for the HTML block in this screenshot.",
    ],
  });

  const { default: userEvent } = await import("@testing-library/user-event");
  const user = userEvent.setup({ document: iframeDoc as unknown as Document });
  // jsdom has no layout, so ProseMirror cannot select the block under the mouse, and the focus that
  // comes with the first click redraws the block before the click lands. A browser needs one click.
  await user.click(calloutDiv);
  await user.click(await iframeQueries.findByText("Hello from raw HTML"));

  const textarea = await waitFor(
    () => {
      const frame = iframeBody.querySelector(
        '.tc-tiddler-frame[data-tiddler-title="Html Block Note"]',
      ) as HTMLElement | null;
      const el = frame?.querySelector<HTMLTextAreaElement>('[data-block="htmlBlock"] textarea');
      expect(el).toBeTruthy();
      return el as HTMLTextAreaElement;
    },
    { timeout: 15000 },
  );
  expect(textarea.value).toBe(htmlSource);

  await captureDocument(iframeDoc, {
    name: "notion-block-editor-02-html-block-edit-mode",
    expectations: [
      "After clicking the rendered callout box, the HTML block now shows an editable textarea containing the raw HTML source '<div class=\"callout\">Hello from raw HTML</div>'.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);

it("captures a new note typed with Notion-style shortcuts saving as real wikitext", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByRole("button", { name: "New note" }));
  const frame = await waitFor(
    () => {
      const element = iframeBody.querySelector(
        '.tc-tiddler-frame[data-tiddler-title="Untitled"]',
      ) as HTMLElement | null;
      expect(element?.querySelector(".ProseMirror")).toBeTruthy();
      return element as HTMLElement;
    },
    { timeout: 15000 },
  );
  const editor = frame.querySelector(".ProseMirror") as HTMLElement;
  await user.click(editor);
  await user.keyboard("# Heading One");
  await user.keyboard("{Enter}{Enter}");
  await user.keyboard("- item one");
  await user.tab();

  await captureDocument(iframeDoc, {
    name: "notion-block-editor-03-typed-shortcuts",
    expectations: [
      "The note body shows a large styled heading reading 'Heading One' (not literal '#' characters).",
      "Below the heading, a bulleted list item reading 'item one' is visible (not a literal '-' character).",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
