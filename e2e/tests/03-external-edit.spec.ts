import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { button, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";

const app = useApp("external");
let dir = "";

// The syncer asks the backend for changes every 60 s (TiddlyWiki's default).
const POLL = { timeout: 75_000, intervals: [1_000] };
const body = (title: string) => `.tc-tiddler-frame[data-tiddler-title="${title}"] .ProseMirror`;
const SEEDED = "Welcome to your local TiddlyWiki.";

test.beforeAll(async () => {
  dir = await openNewWiki(app, "external");
});

test("the open GettingStarted shows its text from disk", async () => {
  const ui = wiki(app.page);
  await expect.poll(() => ui.text({ css: body("GettingStarted") })).toContain(SEEDED);
  await capture(app.page, "external-01-getting-started", [
    "The GettingStarted body starts 'Welcome to your local TiddlyWiki.'",
    "It does not show TiddlyWiki's own 'Welcome to ~TiddlyWiki' text.",
  ]);
});

test("typing in GettingStarted keeps its text on disk", async () => {
  const ui = wiki(app.page);
  await ui.caretAtEnd({ css: body("GettingStarted") });
  await ui.type(" Typed here.");
  const file = join(dir, "tiddlers", "GettingStarted.tid");
  await expect.poll(() => readFileSync(file, "utf8"), { message: "the edit is saved" }).toContain("Typed here.");
  expect(readFileSync(file, "utf8")).toContain(SEEDED);
});

test("a .tid file written by another program shows up in the wiki", async () => {
  test.setTimeout(120_000);
  writeFileSync(
    join(dir, "tiddlers", "Field notes.tid"),
    "title: Field notes\ntype: text/vnd.tiddlywiki\n\nWritten by another editor.\n",
  );
  const ui = wiki(app.page);
  await expect
    .poll(() => ui.eval<boolean>("return win.$tw.wiki.tiddlerExists('Field notes');"), {
      message: "the syncer loads the new file",
      ...POLL,
    })
    .toBe(true);

  await ui.click(button("Open command menu"));
  await ui.fill({ css: "[cmdk-input]" }, "Field notes");
  await ui.click({ role: "option", name: /^Field notes/ });
  await expect.poll(() => ui.text({ css: body("Field notes") })).toContain("Written by another editor.");
  await capture(app.page, "external-02-new-file", [
    "A 'Field notes' tiddler is open in the story river.",
    "Its body reads 'Written by another editor.'",
  ]);
});

test("a disk edit to an open tiddler shows in its editor", async () => {
  test.setTimeout(120_000);
  writeFileSync(
    join(dir, "tiddlers", "Field notes.tid"),
    "title: Field notes\ntype: text/vnd.tiddlywiki\n\nRewritten by another editor.\n",
  );
  const ui = wiki(app.page);
  await expect
    .poll(() => ui.text({ css: body("Field notes") }), { message: "the editor shows the new text", ...POLL })
    .toContain("Rewritten by another editor.");
  await capture(app.page, "external-03-open-file-changed", [
    "The open 'Field notes' body reads 'Rewritten by another editor.'",
  ]);
});
