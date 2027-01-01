import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createElement } from "react";

import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { citeAddSource, citeRemoveSource, citeRender, docsRender, openDesktopPath, twPutTiddler } from "../src/lib/api";
import type { TwFields } from "../src/lib/types";
import App from "../src/App";
import { withCitations } from "../src/wiki/plugins/tiddly-docs/citations";
import { openNote, TestWiki, waitForTiddlerSynced, type WikiOpenSession } from "./test-utils";

const BIB = `@book{lee2020, author = {Lee, Ann}, title = {Writing with Sources}, date = {2020}}
@book{smith2024, author = {Smith, Jo}, title = {Spacing}, date = {2024}}`;

const MARKDOWN =
  "Spacing works [@smith2024], see @lee2020. Mail a@b.org, ask @nobody, code `[@lee2020]`.\n\n<<bibliography>>";
const FOOTNOTES = "One.[^1] Two.^[See @smith2024 for more.] Three.^[@smith2024]\n\n[^1]: Body.\n\n    Also [@lee2020].";
const TABLE = "| a | b |\n| - | - |\n| x [@lee2020] | <ul><li>y [@smith2024]</li></ul> {{Md cell}} |";
const OWN_LIST = 'Own [@lee2020].\n\n<<bibliography "[all[current]]">>';
const WIKITEXT = "Spacing works [@smith2024].\n\n<<bibliography>>\n\nAfter the list.";

const wordsOf = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ");

/** Exporting a note that cites sources, through the real dialog, plugin and Rust core. */
describe("export with citations", () => {
  let wiki: TestWiki | undefined;
  let dir: string | undefined;
  let bib = "";

  afterEach(async () => {
    if (bib) await citeRemoveSource(bib);
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const exportNote = async (session: WikiOpenSession, title: string) => {
    const { iframeWin, iframeQueries, user } = session;
    (
      iframeWin as unknown as {
        $tw: { wiki: { addTiddler(fields: object): void } };
      }
    ).$tw.wiki.addTiddler({
      title: "$:/config/ViewToolbarButtons/Visibility/$:/plugins/tiddly-app-docs/ui/ButtonExport",
      text: "show",
    });
    await waitForTiddlerSynced(iframeWin, title);
    openNote(iframeWin, title);
    const frame = await waitFor(() => {
      const found = session.iframeDoc.querySelector<HTMLElement>(`[data-tiddler-title="${title}"]`);
      expect(found).toBeTruthy();
      return found!;
    });
    await user.click(await within(frame).findByRole("button", { name: "Export" }));
    const dialog = within(await iframeQueries.findByRole("dialog"));
    const html = await dialog.findByRole("button", { name: "HTML" });
    await user.click(await dialog.findByRole("button", { name: "PDF" }));
    await user.click(html);
    await user.click(dialog.getByRole("button", { name: "Markdown" }));
    await user.click(dialog.getByRole("button", { name: "Export 2 files" }));
    await waitFor(() => expect(dialog.getAllByLabelText("Saved")).toHaveLength(2), { timeout: 20000 });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());
    const read = (extension: string) => readFileSync(join(wiki!.rootPath, "exports", `${title}.${extension}`), "utf8");
    const body = new DOMParser().parseFromString(read("html"), "text/html").body;
    return {
      html: body,
      text: wordsOf(body),
      markdown: read("md"),
    };
  };

  it("formats citations and lists the references, and keeps the keys in Markdown", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    dir = mkdtempSync(join(tmpdir(), "tiddly-cite-export-"));
    bib = join(dir, "library.bib");
    writeFileSync(bib, BIB);
    await citeAddSource(bib);
    await twPutTiddler("Md paper", {
      type: "text/x-markdown",
      text: MARKDOWN,
    } as unknown as TwFields);
    await twPutTiddler("Wt paper", { text: WIKITEXT } as unknown as TwFields);
    await twPutTiddler("Md notes", {
      type: "text/x-markdown",
      text: FOOTNOTES,
    } as unknown as TwFields);
    await twPutTiddler("Md own", { type: "text/x-markdown", text: OWN_LIST } as unknown as TwFields);
    await twPutTiddler("Md cell", { text: "z @lee2020" } as unknown as TwFields);
    await twPutTiddler("Md table", { type: "text/x-markdown", text: TABLE } as unknown as TwFields);
    render(createElement(App));
    const session = await wiki.open();
    const setStyle = (text: string) =>
      (session.iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: object): void } } }).$tw.wiki.addTiddler({
        title: "$:/config/tiddly-cite/style",
        text,
      });
    setStyle("apa");

    for (const title of ["Md paper", "Wt paper"]) {
      const { html, text, markdown } = await exportNote(session, title);
      expect(text).toContain("Spacing works (Smith, 2024)");
      expect(text).not.toContain("bibliography>");
      if (title === "Wt paper") expect(text).toMatch(/Smith, J\. \(2024\)\..*After the list\./);
      expect(html.querySelector("#refs")?.textContent).toContain("Smith, J. (2024)");
      expect(markdown).toContain("Spacing works [@smith2024]");
      expect(markdown).not.toContain("bibliography");
      if (title === "Md paper") {
        expect(text).toContain("see Lee (2020). Mail a@b.org, ask @nobody, code [@lee2020].");
        expect(html.querySelector("#refs em")?.textContent).toContain("Writing with sources");
      }
      if (title === "Wt paper") expect(markdown).toContain("::: {#refs .references}\n:::\n\nAfter the list.");
    }

    const table = await exportNote(session, "Md table");
    expect(table.html.querySelector("table")?.textContent).toMatch(
      /x \(Lee, 2020\)\s*y \(Smith, 2024\)\s*z Lee \(2020\)/,
    );
    expect(table.html.querySelectorAll("#refs .csl-entry")).toHaveLength(2);
    expect(table.markdown).toContain("[@lee2020]");
    expect(table.markdown).toContain("[@smith2024]");

    const own = await exportNote(session, "Md own");
    expect(own.html.querySelectorAll("#refs .csl-entry")).toHaveLength(1);

    setStyle("ieee");
    const { html, text, markdown } = await exportNote(session, "Md notes");
    expect(text).not.toContain("@");
    expect(text).not.toContain("^");
    expect(html.querySelectorAll("#footnotes li, .footnotes li")).toHaveLength(3);
    const entries = [...html.querySelectorAll("#refs .csl-entry")];
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(entry.querySelectorAll("p, div").length).toBe(0);
      expect(wordsOf(entry).trim()).toMatch(/^\[\d\] [A-Z]\./);
    }
    expect(markdown).toContain("[@lee2020]");
  }, 90000);

  it("lets library text add no element or handler to the HTML, and links a DOI with <>", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    bib = join(wiki.rootPath, "library.bib");
    writeFileSync(
      bib,
      "@book{a, title = {A}, url = {https://x.test/><svg onload=alert(1)>}}@book{b, doi = {10.1/<1>}}",
    );
    await citeAddSource(bib);
    const request = { sections: [{ title: null, format: "markdown", source: "[@a; @b]\n\n<<bibliography>>" }] };
    const render = async (...args: Parameters<typeof citeRender>) => {
      const out = await citeRender(...args);
      const html = '<a href="https://y.test">y</a>{onclick=alert(2)} !<a href="https://t.test/p">p</a>';
      return { ...out, bibliography: [...out.bibliography, { key: "c", html }] };
    };
    const cited = await withCitations({ getTiddler: () => ({ fields: {} }) }, { cite_render: render }, request, "html");
    const { body } = new DOMParser().parseFromString(await docsRender(cited, "html"), "text/html");
    expect(body.querySelectorAll("svg, img, [onload], [onclick]")).toHaveLength(0);
    expect(body.querySelector('a[href="https://doi.org/10.1/%3C1%3E"]')).not.toBeNull();
  });
});
