// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test } from "vitest";
import { validatePack } from "../src/wiki/template-src/plugin-validate";

const require = createRequire(import.meta.url);

test("the downloadable reading plugins boot together and use the same note fields", async () => {
  const tw = require("tiddlywiki").TiddlyWiki();
  for (const slug of ["reading-queue", "reading-views", "reading-tools"]) {
    const source = readFileSync(`web/static/examples/${slug}.tid`, "utf8");
    const separator = source.indexOf("\n\n");
    const header = source.slice(0, separator);
    const text = source.slice(separator + 2);
    const fields = { ...tw.utils.parseFields(header), text };
    expect(validatePack(fields, ["list", "link", "button", "action-setfield"])).toMatchObject({
      ok: true,
      errors: [],
      risks: [],
      warnings: [],
    });
    tw.preloadTiddler(fields);
  }
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  const wiki = tw.wiki;
  const guide = readFileSync("web/docs/authoring/first-plugin.md", "utf8");
  const books = JSON.parse(guide.split("```json\n")[1].split("\n```")[0]);
  for (const [page, module] of [
    ["widget", "badge"],
    ["filter-operator", "status"],
  ]) {
    const source = readFileSync(`web/docs/authoring/${page}.md`, "utf8");
    expect(source).toContain(wiki.getTiddlerText(`$:/plugins/user/reading-tools/${module}.js`));
  }
  wiki.addTiddlers(books);
  const card = "$:/plugins/user/reading-queue/card";
  const tab = "$:/plugins/user/reading-views/tab";
  expect(wiki.getTiddlersWithTag("$:/tags/HomeWidget")).toContain(card);
  expect(wiki.getTiddlersWithTag("$:/tags/tiddly/anchor/calendar-views")).toContain(tab);
  const title = books[0].title;
  const badge = () => wiki.renderText("text/plain", "text/vnd.tiddlywiki", `<$reading-badge tiddler="${title}"/>`);
  expect(badge()).toBe("unread");
  expect(wiki.renderTiddler("text/plain", card)).toContain(title);
  const badgeNode = tw.fakeDocument.createElement("div");
  const badgeWidget = wiki.makeWidget(wiki.parseText("text/vnd.tiddlywiki", `<$reading-badge tiddler="${title}"/>`), {
    document: tw.fakeDocument,
  });
  badgeWidget.render(badgeNode, null);
  expect(badgeNode.textContent).toBe("unread");
  const action = wiki.getTiddlerText(card).match(/<\$action-setfield .*?\/>/)[0];
  wiki.invokeActionString(action, undefined, { currentTiddler: title }, {});
  badgeWidget.refresh({ [title]: { modified: true } });
  expect(badgeNode.textContent).toBe("read");
  expect(badge()).toBe("read");
  expect(wiki.filterTiddlers("[tag[Reading]readingstatus[read]]")).toEqual([title]);
  expect(wiki.filterTiddlers("[tag[Reading]!readingstatus[read]]")).toEqual([books[1].title]);
  for (const view of [card, tab]) {
    const output = wiki.renderTiddler("text/plain", view);
    expect(output).not.toContain(title);
    expect(output).toContain(books[1].title);
  }
});
