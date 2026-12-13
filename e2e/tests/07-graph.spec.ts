import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { button, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";

const app = useApp("graph");

test.beforeAll(async () => {
  const dir = app.folder("graph");
  // Linked notes on disk before the wiki opens, so the graph has edges.
  const tid = (title: string, text: string) =>
    writeFileSync(join(dir, "tiddlers", `${title}.tid`), `title: ${title}\ntype: text/vnd.tiddlywiki\n\n${text}\n`);
  app.folder("graph/tiddlers");
  tid("Alpha", "Links to [[Beta]] and [[Gamma]].");
  tid("Beta", "Links back to [[Alpha]].");
  tid("Gamma", "A leaf.");
  await openNewWiki(app, "graph");
});

test("the Graph view draws the linked notes", async () => {
  const ui = wiki(app.page);
  await ui.click(button("Graph view"));
  await expect.poll(() => ui.text({ css: ".tb-crumb" })).toBe("Graph");
  await expect
    .poll(() => ui.count({ text: /3 visible \/ 3 total nodes · 3 visible \/ 3 total edges/ }), { timeout: 20_000 })
    .toBe(1);
  await expect.poll(() => ui.count({ css: ".tc-tiddler-frame canvas" })).toBeGreaterThan(0);
  await capture(app.page, "graph-01-view", [
    "The Graph view shows nodes for Alpha, Beta and Gamma joined by edges.",
    "No error message is shown.",
  ]);
});
