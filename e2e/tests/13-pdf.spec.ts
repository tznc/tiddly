import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { button, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";
import { refocus } from "../native.ts";
import { textPdf } from "../pdf-fixture.ts";

const app = useApp("pdf");
let dir = "";
const POLL = { timeout: 75_000, intervals: [1_000] };

/**
 * Selects one text-layer line as a mouse drag would leave it, then releases the mouse there.
 * The e2e plugin cannot drag, so the selection is set directly; the viewer reacts to the mouseup.
 */
const selectLine = async (scope: string, line: string) => {
  // The text layer is drawn after the canvas, so wait for the line's span first.
  await expect
    .poll(
      () =>
        wiki(app.page).eval<boolean>(
          `return Array.from(doc.querySelectorAll(${JSON.stringify(`${scope} .textLayer span`)}))
             .some(function (s) { return s.textContent.indexOf(${JSON.stringify(line)}) === 0; });`,
        ),
      { message: `the text layer shows "${line}"`, ...POLL },
    )
    .toBe(true);
  await wiki(app.page).eval(
    `var span = Array.from(doc.querySelectorAll(${JSON.stringify(`${scope} .textLayer span`)}))
       .find(function (s) { return s.textContent.indexOf(${JSON.stringify(line)}) === 0; });
     if (!span) throw new Error('no text span for ${line}');
     var range = doc.createRange(); range.selectNodeContents(span);
     var sel = win.getSelection(); sel.removeAllRanges(); sel.addRange(range);
     var box = span.getBoundingClientRect();
     span.dispatchEvent(new win.MouseEvent('mouseup', { bubbles: true, clientX: box.right, clientY: box.bottom }));
     return null;`,
  );
};

const tiddlerFiles = () => readdirSync(join(dir, "tiddlers"));

test.beforeAll(async () => {
  dir = await openNewWiki(app, "pdf");
});

test("a PDF tiddler written to the wiki folder opens in the viewer", async () => {
  test.setTimeout(150_000);
  // Another program writes a PDF tiddler (base64 text, as TiddlyWiki stores binary tiddlers).
  writeFileSync(
    join(dir, "tiddlers", "Paper.pdf.tid"),
    `title: Paper.pdf\ntype: application/pdf\n\n${textPdf(40).toString("base64")}`,
  );
  await refocus(app.pid);
  const ui = wiki(app.page);
  await expect
    .poll(() => ui.eval<boolean>("return win.$tw.wiki.tiddlerExists('Paper.pdf');"), { message: "the PDF loads", ...POLL })
    .toBe(true);

  await ui.click(button("Open command menu"));
  await ui.fill({ css: "[cmdk-input]" }, "Paper.pdf");
  await ui.click({ role: "option", name: /^Paper\.pdf/ });
  await expect.poll(() => ui.count({ css: ".tiddly-pdf-page canvas" }), { message: "pages render", ...POLL }).toBeGreaterThan(0);
  await expect.poll(() => ui.text({ css: ".tiddly-pdf-toolbar" })).toContain("/ 40");
  expect(await ui.count({ css: ".tiddly-pdf-page canvas" })).toBeLessThan(10);
  await capture(app.page, "pdf-01-viewer", [
    "Paper.pdf is open in the story river and shows page 1 headed 'Chapter 1'.",
    "A toolbar above it shows page 1 / 40 and zoom buttons.",
  ]);
});

test("highlighting text saves an annotation tiddler", async () => {
  const ui = wiki(app.page);
  await selectLine(".tc-story-river", "Line 3 of page 1");
  await ui.click(button("Highlight green"));
  await expect
    .poll(() => tiddlerFiles().find((name) => name.startsWith("Paper.pdf_annotation_")), { message: "saved to disk", ...POLL })
    .toBeTruthy();
  const file = tiddlerFiles().find((name) => name.startsWith("Paper.pdf_annotation_")) as string;
  const saved = readFileSync(join(dir, "tiddlers", file), "utf8");
  expect(saved).toContain("pdf-quote: Line 3 of page 1. Attention replaces recurrence.");
  expect(saved).toContain("pdf-page: 1");
  expect(saved).toMatch(/^tags: (\[\[)?Paper\.pdf(\]\])? pdf-annotation$/m);
  await expect.poll(() => ui.count({ css: ".tiddly-pdf-highlight" })).toBe(1);
  await capture(app.page, "pdf-02-highlight", [
    "Line 3 on page 1 of the PDF has a green highlight.",
  ]);
});

test("reading beside notes quotes a highlight into the literature note", async () => {
  test.setTimeout(150_000);
  const ui = wiki(app.page);
  await ui.click(button("Read beside notes"));
  await expect.poll(() => ui.count({ css: ".tiddly-pdf-slot .tiddly-pdf-page canvas" }), POLL).toBeGreaterThan(0);
  await expect.poll(() => ui.count({ css: '.tc-tiddler-frame[data-tiddler-title="Paper notes"]' })).toBe(1);

  await selectLine(".tiddly-pdf-slot", "Line 5 of page 1");
  await ui.click(button("Quote into note"));
  const note = join(dir, "tiddlers", "Paper notes.tid");
  await expect
    .poll(() => (existsSync(note) ? readFileSync(note, "utf8") : ""), { message: "the note holds the quote", ...POLL })
    .toMatch(/\{\{Paper\.pdf\/annotation\/\d+\|\|\$:\/plugins\/tiddly-pdf\/ui\/QuoteTemplate\}\}/);
  expect(readFileSync(note, "utf8")).toContain("note-stage: literature");
  await expect
    .poll(() => ui.text({ css: '.tc-tiddler-frame[data-tiddler-title="Paper notes"]' }))
    .toContain("Line 5 of page 1. Attention replaces recurrence.");
  await capture(app.page, "pdf-03-beside-notes", [
    "The PDF is in a pane on the left with line 5 of page 1 highlighted.",
    "The 'Paper notes' tiddler on the right quotes 'Line 5 of page 1…' with a 'Paper.pdf, p. 1' link.",
  ]);
});
