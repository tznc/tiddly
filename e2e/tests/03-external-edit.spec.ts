import { writeFileSync } from "node:fs";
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

test.beforeAll(async () => {
  dir = await openNewWiki(app, "external");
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
  await ui.type("Field notes");
  await ui.click({ role: "option", name: /^Field notes/ });
  const body = `.tc-tiddler-frame[data-tiddler-title="Field notes"] .ProseMirror`;
  await expect.poll(() => ui.text({ css: body })).toContain("Written by another editor.");
  await capture(app.page, "external-01-new-file", [
    "A 'Field notes' tiddler is open in the story river.",
    "Its body reads 'Written by another editor.'",
  ]);
});
