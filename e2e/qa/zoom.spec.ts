import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { button, shell, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";
import { menu, refocus } from "../native.ts";

const app = useApp("zoom");

const press = (chord: string) => execFileSync("xdotool", ["key", "--clearmodifiers", chord]);
const FILE_MENU = 1;
const VIEW_MENU = 4;
const note = `.tc-tiddler-frame[data-tiddler-title="Untitled"]`;

let fullWidth = 0;

const zoom = () =>
  app.page.evaluate<number>("window.innerWidth").then((width) => Math.round((fullWidth / width) * 20) * 5);
const expectZoom = (percent: number, message: string) => expect.poll(zoom, { message }).toBe(percent);

test.beforeAll(async () => {
  await openNewWiki(app, "zoom");
  fullWidth = await app.page.evaluate<number>("window.innerWidth");
});

test("each zoom key is one step while typing in a note", async () => {
  const ui = wiki(app.page);
  await ui.click(button("New note"));
  await ui.click({ css: `${note} .ProseMirror` });
  await refocus(app.pid);
  let expected = 100;
  for (const [chord, step] of [
    ["ctrl+equal", 5],
    ["ctrl+shift+equal", 5],
    ["ctrl+KP_Add", 5],
    ["ctrl+minus", -5],
    ["ctrl+KP_Subtract", -5],
  ] as const) {
    press(chord);
    expected += step;
    await expectZoom(expected, chord);
    await new Promise((resolve) => setTimeout(resolve, 400));
    await expectZoom(expected, `${chord} is one step only`);
  }
  expect(await ui.text({ css: `${note} .ProseMirror` }), "no key is typed into the note").toBe("");
});

test("the View menu zooms and the slider in Settings follows", async () => {
  await menu(app.pid, FILE_MENU, 6);
  await expect.poll(() => shell(app.page).count({ role: "dialog", name: "Settings" })).toBe(1);
  await shell(app.page).click({ css: "[role=tab]", text: "Appearance" });
  const value = () =>
    shell(app.page).eval<string>(
      "var s = doc.querySelector('[role=slider]'); return s && s.getAttribute('aria-valuetext')",
    );
  await expect.poll(value).toBe("105%");
  await menu(app.pid, VIEW_MENU, 1);
  await expectZoom(110, "View > Zoom In");
  await expect.poll(value).toBe("110%");
  await menu(app.pid, VIEW_MENU, 2);
  await expectZoom(105, "View > Zoom Out");
  for (let percent = 110; percent <= 200; percent += 5) {
    press("ctrl+equal");
    await expectZoom(percent, "ctrl+equal");
  }
  press("ctrl+equal");
  await expect.poll(value).toBe("200%");
  await capture(app.page, "zoom-01-settings-at-200", [
    "Settings > Appearance is open at twice the normal size.",
    "The UI zoom slider and its 200% value are in view and usable.",
  ]);
});
