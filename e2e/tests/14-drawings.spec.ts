import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { button, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";
import { refocus } from "../native.ts";

const app = useApp("drawings");
let dir = "";
const POLL = { timeout: 75_000, intervals: [1_000] };
const frame = (title: string) => `.tc-tiddler-frame[data-tiddler-title="${title}"]`;

const el = (id: string, extra: Record<string, unknown>) => ({ id, x: 0, y: 0, width: 160, height: 80, ...extra });
const SCENE = JSON.stringify({
  type: "excalidraw",
  version: 2,
  elements: [
    el("box", { type: "rectangle", strokeColor: "#1971c2", backgroundColor: "#a5d8ff", fillStyle: "solid" }),
    el("ellipse", { type: "ellipse", x: 260, strokeColor: "#2f9e44", backgroundColor: "#b2f2bb", fillStyle: "solid" }),
    el("arrow", {
      type: "arrow",
      x: 165,
      y: 40,
      width: 90,
      height: 0,
      points: [
        [0, 0],
        [90, 0],
      ],
    }),
    el("label", {
      type: "text",
      y: 110,
      width: 240,
      height: 25,
      text: "Hippocampus → Cortex",
      originalText: "Hippocampus → Cortex",
      fontSize: 20,
      fontFamily: 5,
    }),
  ],
  appState: { viewBackgroundColor: "#ffffff" },
  files: {},
});

const openFromPalette = async (title: string) => {
  const ui = wiki(app.page);
  await ui.click(button("Open command menu"));
  await ui.fill({ css: "[cmdk-input]" }, title);
  await ui.click({ role: "option", name: new RegExp(`^${title}`) });
};

test.beforeAll(async () => {
  dir = await openNewWiki(app, "drawings");
});

test("a .excalidraw file in the wiki folder shows as a drawing", async () => {
  test.setTimeout(150_000);
  // Another Excalidraw tool saves a drawing into the wiki folder.
  writeFileSync(join(dir, "tiddlers", "Architecture.excalidraw"), SCENE);
  await refocus(app.pid);
  const ui = wiki(app.page);
  await expect
    .poll(() => ui.eval<string>("return String(win.$tw.wiki.getTiddler('Architecture')?.fields.type ?? '');"), {
      message: "the drawing loads",
      ...POLL,
    })
    .toBe("application/vnd.excalidraw+json");

  await openFromPalette("Architecture");
  await expect
    .poll(() => ui.count({ css: `${frame("Architecture")} .tiddly-excalidraw-preview svg` }), {
      message: "the preview renders",
      ...POLL,
    })
    .toBe(1);
  await capture(app.page, "drawings-01-preview", [
    "The Architecture tiddler shows a drawing: a blue rectangle, an arrow and a green ellipse, with a hand-drawn label.",
    "No scene JSON is visible.",
  ]);
});

test("a {{transclusion}} embeds the drawing in another tiddler", async () => {
  test.setTimeout(150_000);
  writeFileSync(
    join(dir, "tiddlers", "Notes.tid"),
    "title: Notes\ntype: text/vnd.tiddlywiki\n\nDiagram:\n\n{{Architecture}}\n",
  );
  await refocus(app.pid);
  const ui = wiki(app.page);
  await expect
    .poll(() => ui.eval<boolean>("return win.$tw.wiki.tiddlerExists('Notes');"), { message: "the note loads", ...POLL })
    .toBe(true);
  await openFromPalette("Notes");
  await expect
    .poll(() => ui.count({ css: `${frame("Notes")} .tiddly-excalidraw-preview svg` }), {
      message: "the embed renders",
      ...POLL,
    })
    .toBe(1);
  await capture(app.page, "drawings-02-embed", ["The Notes tiddler shows 'Diagram:' followed by the same drawing."]);
});

test("editing the drawing saves the scene back to the .excalidraw file", async () => {
  test.setTimeout(150_000);
  const ui = wiki(app.page);
  await ui.click({ css: `${frame("Architecture")} .tiddly-excalidraw-edit` });
  await expect
    .poll(() => ui.count({ css: ".tiddly-excalidraw-overlay .excalidraw canvas" }), {
      message: "the editor opens",
      ...POLL,
    })
    .toBeGreaterThan(0);
  await capture(app.page, "drawings-03-editor", [
    "The full-screen Excalidraw editor covers the wiki and shows the drawing, with a Done button at the top right.",
  ]);

  // Clear the canvas from the editor's menu, as a user would.
  await ui.click({ css: '.tiddly-excalidraw-overlay [data-testid="main-menu-trigger"]' });
  await ui.click({ text: "Reset the canvas", in: ".tiddly-excalidraw-overlay" });
  // Excalidraw renders its confirm dialog in a portal on <body>.
  await ui.click(button("Confirm"));
  const file = join(dir, "tiddlers", "Architecture.excalidraw");
  await expect
    .poll(() => JSON.parse(readFileSync(file, "utf8")).elements.length, {
      message: "the autosave reaches disk",
      ...POLL,
    })
    .toBe(0);
  expect(existsSync(`${file}.meta`), "the other fields go to the .meta sidecar").toBe(true);
  expect(readFileSync(`${file}.meta`, "utf8")).toMatch(/^title: Architecture$/m);

  await ui.click(button("Done"));
  await expect.poll(() => ui.count({ css: ".tiddly-excalidraw-overlay" }), POLL).toBe(0);
  await expect
    .poll(() => ui.count({ css: `${frame("Architecture")} .tiddly-excalidraw-empty` }), {
      message: "the preview is empty",
      ...POLL,
    })
    .toBe(1);
  await capture(app.page, "drawings-04-emptied", [
    "The Architecture tiddler now shows the dashed 'Empty drawing. Click to draw.' placeholder.",
  ]);
});
