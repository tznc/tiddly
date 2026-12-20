import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  citeStyles,
  citeAddSource,
  citeLibrary,
  citeRemoveSource,
  citeRender,
  citeSources,
  openDesktopPath,
} from "../src/lib/api";
import { TestWiki } from "./test-utils";

const BIB =
  "@book{lee2020, author = {Lee, Ann}, title = {Writing with Sources}, date = {2020}}";
const STYLE = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info><title>t</title><id>t</id><updated>2026-12-17T00:00:00+00:00</updated></info>
  <citation><layout prefix="[" suffix="]"><text variable="citation-number"/></layout></citation>
</style>`;

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => "resolved",
    (error: unknown) => String(error),
  );

/** The cite_* shell commands, through the real Rust handlers. */
describe("cite commands", () => {
  let wiki: TestWiki | undefined;
  let dir: string | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("adds a library file, reads it, formats a citation and removes it", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    dir = mkdtempSync(join(tmpdir(), "tiddly-cite-"));
    const bib = join(dir, "library.bib");
    writeFileSync(bib, BIB);

    expect(await citeSources()).toEqual([]);
    expect(await citeAddSource(bib)).toEqual([
      { path: bib, entries: 1, error: null },
    ]);

    const library = await citeLibrary();
    expect(library.map((item) => item.id)).toEqual(["lee2020"]);

    const rendered = await citeRender([
      [{ key: "lee2020", suffix: ", p. 12" }],
      [{ key: "nope" }],
    ]);
    expect(rendered.citations[0]).toContain("Lee");
    expect(rendered.citations[0]).toContain("12");
    expect(rendered.bibliography.map((entry) => entry.key)).toEqual([
      "lee2020",
    ]);
    expect(rendered.missing).toEqual(["nope"]);

    expect(await citeRemoveSource(bib)).toEqual([]);
    expect(await citeLibrary()).toEqual([]);
  });

  it("uses a .csl style file and refuses other paths", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    dir = mkdtempSync(join(tmpdir(), "tiddly-cite-"));
    const bib = join(dir, "library.bib");
    const style = join(dir, "numeric.csl");
    writeFileSync(bib, BIB);
    writeFileSync(style, STYLE);
    await citeAddSource(bib);

    const rendered = await citeRender([[{ key: "lee2020" }]], style);
    expect(rendered.citations[0]).toContain("[1]");
    expect(await failure(citeRender([[{ key: "lee2020" }]], bib))).toMatch(
      /Unknown citation style/,
    );
    expect(await failure(citeAddSource(join(dir, "missing.bib")))).toMatch(
      /not found/,
    );
  });

  it("lists the bundled styles and formats with APA 7 by default", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    dir = mkdtempSync(join(tmpdir(), "tiddly-cite-"));
    const bib = join(dir, "library.bib");
    writeFileSync(bib, BIB);
    await citeAddSource(bib);

    const styles = await citeStyles();
    expect(styles.map((style) => style.id)).toEqual([
      "apa",
      "chicago-author-date",
      "harvard-cite-them-right",
      "ieee",
      "nlm-citation-sequence",
    ]);
    const apa = await citeRender([[{ key: "lee2020", suffix: ", p. 12" }]]);
    expect(apa.citations[0]).toContain("(Lee, 2020, p. 12)");
    const ieee = await citeRender([[{ key: "lee2020" }]], "ieee");
    expect(ieee.citations[0]).toContain("[1]");
  });
});
