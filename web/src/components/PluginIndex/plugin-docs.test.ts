import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { entries, shared, packTitle } from "./entries.ts";
import { FIRST_PARTY_PLUGINS } from "../../../../src/wiki/plugins/registry.ts";
import { ANCHORS } from "../../../../src/wiki/plugins/anchors.ts";

test("every built-in plugin has one searchable reference page", () => {
  const slugs = new Set(entries.map(([, slug]) => slug));
  assert.equal(slugs.size, entries.length);
  for (const { slug } of FIRST_PARTY_PLUGINS) assert.ok(slugs.has(slug), slug);
  for (const [name, slug] of entries) {
    const page = readFileSync(`docs/reference/plugins/${slug}.md`, "utf8");
    assert.ok(page.includes(packTitle(slug)), slug);
    assert.ok(page.includes(`# ${name}\n`), slug);
  }
  for (const [, slug, sections] of [...entries, ...shared]) {
    const dir = slugs.has(slug) ? "plugins" : "plugin-api";
    const page = readFileSync(`docs/reference/${dir}/${slug}.md`, "utf8");
    const headings = page.split(/^## /m).slice(1);
    const id = (text: string) => text.split("\n")[0]?.toLowerCase().replaceAll(" ", "-");
    const titleId = id(page.split(/^# /m)[1] ?? "");
    for (const [anchor, symbols] of Object.entries(sections)) {
      assert.notEqual(anchor, titleId, `${slug} #${anchor} is the page title`);
      const section = headings.find((text) => id(text) === anchor);
      assert.ok(section, `${slug} missing #${anchor}`);
      for (const symbol of symbols) assert.ok(section.includes(symbol), `${slug} missing ${symbol}`);
    }
  }
});

test("the anchor reference includes all extension points", () => {
  const page = readFileSync("docs/reference/plugin-api/anchors.md", "utf8");
  for (const { name } of ANCHORS) assert.ok(page.includes(name), name);
});

test("plugin references pin implementation and test links to reviewed files", () => {
  for (const [, slug] of entries) {
    const page = readFileSync(`docs/reference/plugins/${slug}.md`, "utf8");
    const sources = [
      ...page.matchAll(
        /\[(Implementation|Related tests)\]\(https:\/\/github\.com\/tznc\/tiddly\/blob\/([a-f0-9]{40})\/([^)]+)\)/g,
      ),
    ];
    assert.deepEqual(
      sources.map((match) => match[1]),
      ["Implementation", "Related tests"],
      slug,
    );
    assert.equal(new Set(sources.map((match) => match[2])).size, 1, slug);
    for (const [, , , path] of sources) assert.ok(readFileSync("../" + path, "utf8").length, slug);
    assert.ok(page.includes("../compatibility.md#version-and-verification"), slug);
  }
});
