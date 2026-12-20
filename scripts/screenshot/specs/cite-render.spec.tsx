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
import { TestWiki, Verifier } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const BIB = `@book{lee2020, author = {Lee, Ann}, title = {Writing with Sources}, publisher = {Example Press}, date = {2020}}
@article{smith2024, author = {Smith, Jane and M{\\"u}ller, J{\\"o}rg}, title = {Spaced Repetition at Scale},
  journaltitle = {Nature}, date = {2024-03}, volume = {12}, pages = {101--120}}`;

const WIKITEXT =
  "Spacing beats cramming [@smith2024]. As @lee2020 argues, sources need context [@lee2020, p. 12].";
const MARKDOWN =
  "Later work [-@smith2024] confirms it. An unknown source [@nope] is flagged.";

/** Two notes with citations and a .bib library added through cite_add_source, both expanded in All. */
const openWikiWithCitations = async (search = "") => {
  render(<App />);
  const wiki = new TestWiki();
  const dir = mkdtempSync(join(tmpdir(), "tiddly-cite-qa-"));
  const bib = join(dir, "library.bib");
  writeFileSync(bib, BIB);
  await openDesktopPath(wiki.rootPath);
  await citeAddSource(bib);
  await twPutTiddler("Wikitext note", { text: WIKITEXT });
  await twPutTiddler("Markdown note", {
    text: MARKDOWN,
    type: "text/x-markdown",
  });
  await twPutTiddler("$:/StoryList", {
    list: "[[Wikitext note]] [[Markdown note]]",
  });
  const session = await wiki.open({ search });
  const { user, iframeQueries } = session;
  // Expand both notes inline in the All view, as a user would.
  await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
  await user.click(await iframeQueries.findByText("Wikitext note"));
  await user.click(await iframeQueries.findByText("Markdown note"));
  return { wiki, ...session };
};

it("captures raw citation text without the plugin", async () => {
  const disabled = encodeURIComponent(
    JSON.stringify(["$:/plugins/tiddly-cite"]),
  );
  const { wiki, iframeDoc, iframeQueries } = await openWikiWithCitations(
    `?disabledPlugins=${disabled}`,
  );
  await iframeQueries.findByText(/\[@lee2020, p\. 12\]/);
  await captureDocument(iframeDoc, {
    name: "cite-render-01-before",
    expectations: [
      "Both notes show raw Pandoc markup such as '[@smith2024]' and '[@lee2020, p. 12]'.",
      "No formatted author-year citations appear.",
    ],
  });
  wiki.disposeWikiShellIframe();
}, 60000);

it("captures formatted citations in wikitext and Markdown tiddlers", async () => {
  const { wiki, iframeDoc, iframeBody, iframeQueries, user } = await openWikiWithCitations();
  await waitFor(
    () =>
      expect(iframeBody.querySelectorAll(".tiddly-cite .citation").length).toBe(
        5,
      ),
    { timeout: 15000 },
  );
  const text = iframeBody.textContent ?? "";
  expect(text).toContain("(Smith & Müller, 2024)");
  expect(text).toContain("Lee (2020)");
  expect(text).toContain("(Lee, 2020, p. 12)");
  expect(text).toContain("(2024)");
  expect(
    iframeBody.querySelector(".tiddly-cite-missing")?.getAttribute("title"),
  ).toBe("Not in your library: nope");
  await captureDocument(iframeDoc, {
    name: "cite-render-02-after",
    expectations: [
      "The wikitext note reads '(Smith & Müller, 2024)', 'As Lee (2020) argues' and '(Lee, 2020, p. 12)' (APA, the default style) with no '@' markup left.",
      "The Markdown note reads 'Later work (2024) confirms it.'",
      "The unknown [@nope] citation shows as '(nope?)', Weavon's missing-key marker, not raw markup.",
    ],
  });

  // Reference tiddlers appear for the cited sources that are in the library, and land on disk.
  const references = expect.arrayContaining(["@lee2020.tid", "@smith2024.tid"]);
  await waitFor(() => expect(wiki.listTidBasenames()).toEqual(references), { timeout: 15000 });
  expect(wiki.listTidBasenames()).not.toContain("@nope.tid");
  expect(
    Verifier.tiddlerContains(
      join(wiki.tiddlersDir, "@lee2020.tid"),
      "cite-intext: (Lee, 2020)",
    ),
  ).toBe(true);
  await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
  await iframeQueries.findByText("@smith2024");
  await captureDocument(iframeDoc, {
    name: "cite-render-03-references",
    expectations: [
      "The All list includes '@lee2020' and '@smith2024' entries next to the two notes.",
      "There is no '@nope' entry.",
    ],
  });
  wiki.disposeWikiShellIframe();
}, 60000);

it("captures the automatic reference list at the foot of an opened note", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const dir = mkdtempSync(join(tmpdir(), "tiddly-cite-qa-"));
  writeFileSync(join(dir, "library.bib"), BIB);
  await openDesktopPath(wiki.rootPath);
  await citeAddSource(join(dir, "library.bib"));
  await twPutTiddler("Wikitext note", { text: WIKITEXT });
  await twPutTiddler("$:/config/tiddly-cite/auto-bibliography", { text: "yes" });
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
  await user.click(await iframeQueries.findByText("Wikitext note"));
  const openButtons = await iframeQueries.findAllByText("Open", { selector: "button, button *" });
  await user.click(openButtons[openButtons.length - 1]);
  const frame = await waitFor(() => {
    const element = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Wikitext note"]');
    expect(element?.querySelectorAll(".tiddly-bibliography-entry").length).toBe(2);
    return element as HTMLElement;
  }, { timeout: 15000 });
  expect(frame.querySelector(".tiddly-bibliography")?.textContent).toContain("Writing with sources");
  await captureDocument(iframeDoc, {
    name: "cite-render-04-auto-bibliography",
    expectations: [
      "The opened 'Wikitext note' ends with two formatted reference entries below the editor: Lee's 'Writing with sources' and Smith and Müller's article (APA).",
    ],
  });
  wiki.disposeWikiShellIframe();
}, 60000);
