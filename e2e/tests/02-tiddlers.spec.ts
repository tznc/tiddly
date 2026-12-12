import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { tidFiles } from "../disk.ts";
import { button, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";

const app = useApp("tiddlers");
let dir = "";

const frame = (title: string) => `.tc-tiddler-frame[data-tiddler-title="${title}"]`;
const onDisk = (title: string) => () => tidFiles(dir).get(title);

test.beforeAll(async () => {
  dir = await openNewWiki(app, "notes");
});

test("New note creates Untitled.tid", async () => {
  const ui = wiki(app.page);
  await ui.click(button("New note"));
  await expect.poll(() => ui.count({ css: frame("Untitled") })).toBe(1);
  await expect.poll(onDisk("Untitled"), { message: "Untitled.tid is written" }).toBeTruthy();
  await capture(app.page, "tiddlers-01-new-note", [
    "An 'Untitled' tiddler is open at the top of the story river.",
    "Its body editor is empty and shows the editor toolbar.",
  ]);
});

test("typing in the body saves the text to disk", async () => {
  const ui = wiki(app.page);
  await ui.caretAtEnd({ css: `${frame("Untitled")} .ProseMirror` });
  await ui.type("Buy oat milk");
  await expect
    .poll(() => onDisk("Untitled")()?.text ?? "", { message: "the body reaches the .tid file" })
    .toContain("Buy oat milk");
  await capture(app.page, "tiddlers-02-edited", ["The 'Untitled' body reads 'Buy oat milk'."]);
});

test("Move to trash removes the file from disk", async () => {
  const ui = wiki(app.page);
  await ui.click(button("Move to trash", { in: frame("Untitled") }));
  await expect.poll(() => ui.count({ css: frame("Untitled") })).toBe(0);
  await expect.poll(onDisk("Untitled"), { message: "Untitled.tid is removed" }).toBeUndefined();
  await expect
    .poll(() => onDisk("$:/TiddlyTrash")()?.text ?? "", { message: "the trash store keeps a copy" })
    .toContain("Buy oat milk");
  await capture(app.page, "tiddlers-03-trashed", ["No 'Untitled' tiddler is left in the story river."]);
});
