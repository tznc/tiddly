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
@book{lee2020, author = {Lee, Ann}, title = {Writing with Sources}, date = {2020}}`;

it("captures formatted citation chips inside the editor", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const bib = join(
    mkdtempSync(join(tmpdir(), "tiddly-cite-qa-")),
    "library.bib",
  );
  writeFileSync(bib, BIB);
  await openDesktopPath(wiki.rootPath);
  await citeAddSource(bib);
  await twPutTiddler("Draft", {
    text: "Spacing beats cramming [@smith2024]. As @lee2020 argues, sources need context [@lee2020, p. 12].",
  });
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();

  await user.click(
    await iframeQueries.findByText("All", { selector: "button *" }),
  );
  await user.click(await iframeQueries.findByText("Draft"));
  const openButtons = await iframeQueries.findAllByText("Open", {
    selector: "button, button *",
  });
  await user.click(openButtons[openButtons.length - 1]);
  const editor = await waitFor(
    () => {
      const element = iframeBody.querySelector(
        '.tc-tiddler-frame[data-tiddler-title="Draft"] .ProseMirror',
      ) as HTMLElement | null;
      expect(
        [...(element?.querySelectorAll(".tiddly-cite-chip") ?? [])].map(
          (chip) => chip.textContent,
        ),
      ).toEqual(["(Smith, 2024)", "Lee (2020)", "(Lee, 2020, p. 12)"]);
      return element as HTMLElement;
    },
    { timeout: 15000 },
  );
  await captureDocument(iframeDoc, {
    name: "cite-editor-chips-01-formatted",
    expectations: [
      "The Draft editor reads 'Spacing beats cramming (Smith, 2024). As Lee (2020) argues, sources need context (Lee, 2020, p. 12).' with each citation on a light chip.",
      "No '[@' markup is visible in the editor.",
    ],
  });

  await user.click(
    editor.querySelectorAll<HTMLElement>(".tiddly-cite-chip")[0],
  );
  await waitFor(() => expect(editor.textContent).toContain("[@smith2024]"));
  expect(editor.querySelectorAll(".tiddly-cite-chip")).toHaveLength(2);
  await captureDocument(iframeDoc, {
    name: "cite-editor-chips-02-editing",
    expectations: [
      "The first citation shows its source '[@smith2024]' for editing; the other two stay formatted chips.",
    ],
  });
  wiki.disposeWikiShellIframe();
}, 60000);
