import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";

const docs = new URL("../../docs/", import.meta.url);
const title = async (path: string) => /^title: "?(.+?)"?$/m.exec(await readFile(new URL(path, docs), "utf8"))?.[1];

test("each plugin page is titled for the people who look for the plugin", async () => {
  const pages = (await readdir(new URL("reference/plugins/", docs))).filter((f) => f !== "index.md");
  assert.ok(pages.length > 0);
  for (const page of pages)
    assert.match((await title(`reference/plugins/${page}`)) ?? "", /^(?!.* API ).+ plugin for TiddlyWiki$/, page);
});

test("the themes page names TiddlyWiki", async () => {
  assert.equal(await title("concepts/themes.md"), "TiddlyWiki themes in Tiddly");
});
