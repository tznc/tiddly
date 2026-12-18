import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { catalogInstall, catalogList, openDesktopPath, pluginBootState } from "../src/lib/api";
import { TestWiki } from "./test-utils";

const TITLE = "$:/themes/acme/dusk";
const PACK = JSON.stringify([
  { title: TITLE, type: "application/json", "plugin-type": "theme", name: "Dusk", text: '{"tiddlers":{}}' },
]);

const writeCatalog = (sha256: string) => {
  const dir = mkdtempSync(join(tmpdir(), "tiddly-catalog-"));
  const packPath = join(dir, "dusk.json");
  writeFileSync(packPath, PACK);
  const entry = {
    id: "acme/dusk",
    title: TITLE,
    name: "Dusk",
    description: "A dark theme",
    version: "1.0.0",
    kind: "theme",
    source: "acme",
    url: packPath,
    sha256,
  };
  const catalogPath = join(dir, "catalog.json");
  writeFileSync(catalogPath, JSON.stringify({ version: 1, sources: [], plugins: [entry] }));
  process.env.TIDDLY_PLUGIN_CATALOG_URL = catalogPath;
  return entry;
};

/* Catalog installs download a pinned pack, check its SHA-256, and leave it pending review. */
describe("plugin catalog", () => {
  let wiki: TestWiki;

  beforeEach(async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
  });

  afterEach(() => {
    delete process.env.TIDDLY_PLUGIN_CATALOG_URL;
  });

  it("lists catalog entries without sign-in", async () => {
    const entry = writeCatalog(createHash("sha256").update(PACK).digest("hex"));
    expect(await catalogList()).toEqual([entry]);
  });

  it("installs a pack whose checksum matches, pending review", async () => {
    writeCatalog(createHash("sha256").update(PACK).digest("hex"));
    expect(await catalogInstall("acme/dusk")).toBe(TITLE);
    expect((await pluginBootState()).pending).toContain(TITLE);
  });

  it("refuses a pack whose checksum does not match", async () => {
    writeCatalog("0".repeat(64));
    await expect(catalogInstall("acme/dusk")).rejects.toThrow(/checksum/);
    expect((await pluginBootState()).pending).not.toContain(TITLE);
  });

  it("refuses an id the catalog does not list", async () => {
    writeCatalog("0".repeat(64));
    await expect(catalogInstall("acme/missing")).rejects.toThrow(/catalog/);
  });
});
