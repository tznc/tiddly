import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import {
  citeAddSource,
  openDesktopPath,
  twPutTiddler,
} from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const BIB = `@article{smith2024, author = {Smith, Jane}, title = {Spaced Repetition at Scale}, journaltitle = {Nature}, date = {2024}}
@book{lee2020, author = {Lee, Ann}, title = {Writing with Sources}, publisher = {Example Press}, date = {2020}}`;

it("captures <<bibliography>> rendered inside the editor", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const bib = join(
    mkdtempSync(join(tmpdir(), "tiddly-cite-qa-")),
    "library.bib",
  );
  writeFileSync(bib, BIB);
  await openDesktopPath(wiki.rootPath);
  await citeAddSource(bib);
  await twPutTiddler("Paper draft", {
    text: "Intro [@smith2024; @lee2020].\n\n!! References\n\n<<bibliography>>",
  });
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();

  await user.click(
    await iframeQueries.findByText("All", { selector: "button *" }),
  );
  await user.click(await iframeQueries.findByText("Paper draft"));
  const openButtons = await iframeQueries.findAllByText("Open", {
    selector: "button, button *",
  });
  await user.click(openButtons[openButtons.length - 1]);
  // The automatic list at the foot of notes is off, so these entries come from the macro itself.
  const block = await waitFor(
    () => {
      const element = iframeBody.querySelector(
        '.tc-tiddler-frame[data-tiddler-title="Paper draft"] .ProseMirror [data-block="macroCallBlock"]',
      ) as HTMLElement | null;
      expect(
        element?.querySelectorAll(".tiddly-bibliography-entry").length,
      ).toBe(2);
      return element as HTMLElement;
    },
    { timeout: 15000 },
  );
  expect(block.textContent).toContain("Writing with sources");
  const editor = block.closest(".ProseMirror") as HTMLElement;
  await waitFor(
    () =>
      expect(editor.querySelector(".tiddly-cite-chip")?.textContent).toBe(
        "(Lee, 2020; Smith, 2024)",
      ),
    {
      timeout: 15000,
    },
  );
  await captureDocument(iframeDoc, {
    name: "cite-editor-bibliography-01",
    expectations: [
      "Inside the Paper draft editor, under the 'References' heading, two APA entries appear: Lee's 'Writing with sources' and Smith's article.",
      "The intro reads 'Intro (Lee, 2020; Smith, 2024).' as a chip, and no '<<bibliography>>' text is visible.",
    ],
  });
  wiki.disposeWikiShellIframe();
}, 60000);
