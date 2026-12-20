import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  citeReferences,
  citeAddSource,
  citeRender,
  citeSources,
  openDesktopPath,
  zoteroSearch,
  zoteroStatus,
} from "../src/lib/api";
import { type FakeZotero, startFakeZotero } from "./fake-zotero";
import { TestWiki } from "./test-utils";

const SMITH = {
  id: "smith2024",
  type: "article-journal",
  title: "Spaced Repetition at Scale",
  author: [{ family: "Smith", given: "Jane" }],
  issued: { "date-parts": [[2024]] },
};

/** Zotero on this computer as a citation source, through the real Rust handlers and a fake Zotero. */
describe("cite commands with Zotero", () => {
  let zotero: FakeZotero;
  let wiki: TestWiki | undefined;

  beforeEach(async () => {
    zotero = await startFakeZotero([SMITH]);
    process.env.TIDDLY_ZOTERO_URL = zotero.url;
  });

  afterEach(async () => {
    delete process.env.TIDDLY_ZOTERO_URL;
    await zotero.close();
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("formats citations from Zotero when it is a source", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    expect(await zoteroStatus()).toEqual({
      localApi: true,
      betterBibtex: true,
      error: null,
    });

    expect(await citeAddSource("zotero")).toEqual([
      { path: "zotero", entries: 0, error: null },
    ]);
    const rendered = await citeRender([
      [{ key: "smith2024" }],
      [{ key: "nope" }],
    ]);
    expect(rendered.citations[0]).toContain("Smith");
    expect(rendered.bibliography.map((entry) => entry.key)).toEqual([
      "smith2024",
    ]);
    expect(rendered.missing).toEqual(["nope"]);
    expect(zotero.exports[0]).toEqual(["smith2024", "nope"]);
  });

  it("searches the Zotero library by citekey", async () => {
    const hits = await zoteroSearch("spaced");
    expect(hits.map((hit) => hit.id)).toEqual(["smith2024"]);
  });

  it("reports a closed Zotero in the source list", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await citeAddSource("zotero");
    await zotero.close();
    const [status] = await citeSources();
    expect(status.path).toBe("zotero");
    expect(status.error).toMatch(/Zotero is not running/);
  });

  it("lists references from Zotero for the keys asked", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await citeAddSource("zotero");
    expect(await citeReferences(["smith2024", "nope"])).toEqual({
      items: [expect.objectContaining({ id: "smith2024" })],
      warning: null,
    });
  });

  it("formats from saved copies, with a warning, when Zotero is closed", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await citeAddSource("zotero");
    await zotero.close();
    const rendered = await citeRender([[{ key: "smith2024" }]], undefined, [
      SMITH,
    ]);
    expect(rendered.citations[0]).toContain("Smith");
    expect(rendered.missing).toEqual([]);
    expect(rendered.warning).toMatch(/Zotero is not running/);
  });
});
