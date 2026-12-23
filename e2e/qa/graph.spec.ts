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
  await expect.poll(() => ui.count({ text: /^3 notes, 3 links$/ }), { timeout: 20_000 }).toBe(1);
  await expect.poll(() => ui.count({ css: ".tiddly-graph-page canvas" })).toBeGreaterThan(0);
  await capture(app.page, "graph-01-view", [
    "The graph fills the space between the sidebar and the details panel; Alpha, Beta and Gamma are joined by lines.",
    "No error message is shown.",
  ]);
});
