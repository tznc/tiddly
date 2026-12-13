import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";
import { refocus } from "../native.ts";

const app = useApp("focus-sync");
let dir = "";

test.beforeAll(async () => {
  dir = await openNewWiki(app, "focus");
});

test("focusing the window loads a disk edit right away", async () => {
  writeFileSync(
    join(dir, "tiddlers", "GettingStarted.tid"),
    "title: GettingStarted\ntype: text/vnd.tiddlywiki\n\nEdited in another program.\n",
  );
  await refocus(app.pid);
  // Well under the syncer's 60 s poll.
  const body = `.tc-tiddler-frame[data-tiddler-title="GettingStarted"] .ProseMirror`;
  await expect
    .poll(() => wiki(app.page).text({ css: body }), { message: "the edit shows after focus", timeout: 5_000 })
    .toContain("Edited in another program.");
  await capture(app.page, "focus-sync-01-edit-loaded", [
    "The open GettingStarted body reads 'Edited in another program.'",
  ]);
});
