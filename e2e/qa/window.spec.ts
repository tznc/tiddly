import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";

const app = useApp("window");

test.beforeAll(async () => {
  await openNewWiki(app, "window");
});

test("a new window shows the tiddler toolbar without scrolling", async () => {
  const button = `.tc-tiddler-frame[data-tiddler-title="GettingStarted"] button[aria-label="Move to trash"]`;
  const hit = await wiki(app.page).eval<string>(
    `var b = doc.querySelector(${JSON.stringify(button)}), r = b.getBoundingClientRect();
     var t = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
     return t && (t === b || b.contains(t)) ? 'visible' : 'covered by ' + __describe(t);`,
  );
  expect(hit, "the GettingStarted 'Move to trash' button").toBe("visible");
  await capture(app.page, "window-01-default-size", [
    "The sidebar, the story river and the inspector all fit in the window.",
    "The GettingStarted toolbar buttons are in view, not under the inspector.",
  ]);
});

test("the search box sits in the centre of the window", async () => {
  const offset = await wiki(app.page).eval<number>(
    `var box = doc.querySelector('.tb-search').getBoundingClientRect();
     return Math.abs((box.left + box.right) / 2 - win.innerWidth / 2);`,
  );
  expect(offset).toBeLessThanOrEqual(1);
});
