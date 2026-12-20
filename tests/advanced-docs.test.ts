// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, expect, test } from "vitest";

const tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki();
const example = (slug: string, index = 0) => {
  const source = readFileSync(`web/docs/advanced/${slug}.md`, "utf8");
  return [...source.matchAll(/\x60{3}text\n([\s\S]*?)\n\x60{3}/g)][index][1];
};
const render = (slug: string, index = 0) =>
  tw.wiki.renderText("text/plain", "text/vnd.tiddlywiki", example(slug, index)).replace(/\s+/g, " ");

beforeAll(async () => {
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  tw.wiki.addTiddlers(JSON.parse(readFileSync("web/static/examples/field-notes.json", "utf8")));
  for (const page of ["lists", "templates"]) {
    const [header, text] = example(page).split("\n\n");
    tw.wiki.addTiddler({ ...tw.utils.parseFields(header), text });
  }
});

test("filter runs and numeric sorting match the published examples", () => {
  expect(render("filters")).toContain("Estuary");
  expect(render("filters")).not.toMatch(/Sandbar|Reed bed/);
  expect(render("fields")).toMatch(/Reed bed.*3.*Sandbar.*7.*Estuary.*12/);
  expect(render("performance")).toMatch(/Estuary.*Reed bed/);
  expect(tw.wiki.filterTiddlers("[tag[Survey]] -[field:review[done]] +[sort[title]]")).toEqual(["Estuary", "Sandbar"]);
});

test("templates, procedures, relationships and list order use the fixture", () => {
  expect(tw.wiki.renderTiddler("text/plain", "Route")).toMatch(/Sandbar.*Reed bed.*Estuary/);
  expect(render("templates", 1)).toMatch(/Estuary.*north.*12.*Reed bed.*north.*3.*Sandbar.*south.*7/);
  expect(render("procedures")).toMatch(/North.*Estuary.*Reed bed.*South.*Sandbar/);
  expect(render("context")).toMatch(/Sandbar mentions Estuary/);
  expect(render("relationships")).toMatch(/Outgoing.*Reed bed.*Incoming.*Reed bed.*Sandbar/);
});

test("dashboard actions change only the selected state", () => {
  const actions = [...example("dashboard").matchAll(/<\$action-setfield .*?\/>/g)];
  expect(actions).toHaveLength(2);
  tw.wiki.invokeActionString(actions[0][0], undefined, {}, {});
  expect(render("dashboard")).toMatch(/Estuary.*Sandbar/);
  tw.wiki.invokeActionString(actions[1][0], undefined, {}, {});
  expect(render("dashboard")).toContain("Reed bed");
  expect(render("dashboard")).not.toContain("Estuary");
  expect(tw.wiki.getTiddler("Estuary").fields.review).toBe("open");
});
