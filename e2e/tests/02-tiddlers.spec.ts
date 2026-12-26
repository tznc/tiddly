import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { tidFiles } from "../disk.ts";
import { button, wiki } from "../dom.ts";
import { newNote, openNewWiki } from "../flows.ts";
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
  await newNote(ui);
  await expect.poll(() => ui.count({ css: frame("Untitled") })).toBe(1);
  await expect.poll(onDisk("Untitled"), { message: "Untitled.tid is written" }).toBeTruthy();
  await capture(app.page, "tiddlers-01-new-note", [
    "An 'Untitled' tiddler is open at the top of the story river.",
    "Its body editor is empty and shows no editor toolbar.",
  ]);
});

test("the editor toolbar shows only while the editor has focus", async () => {
  const ui = wiki(app.page);
  const undo = button("Undo", { in: frame("Untitled") });
  expect(await ui.count(undo), "hidden while viewing").toBe(0);
  await ui.click({ css: `${frame("Untitled")} .ProseMirror` });
  expect(await ui.count(undo), "shown while editing").toBe(1);
  await ui.click(undo);
  expect(await ui.count(undo), "a toolbar click keeps it open").toBe(1);
  await ui.click({ css: `${frame("Untitled")} .tc-title` });
  await expect.poll(() => ui.count(undo), { message: "hidden after leaving the editor" }).toBe(0);
});

test("a click on the empty space under the text starts editing", async () => {
  const ui = wiki(app.page);
  await ui.click({ css: `${frame("Untitled")} .tc-tiddler-body` });
  expect(await ui.count(button("Undo", { in: frame("Untitled") })), "the editor has focus").toBe(1);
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
  await ui.click({ css: `${frame("Untitled")} button[title="More actions"]` });
  await ui.click({ css: `${frame("Untitled")} button[title="Move to trash"]` });
  await expect.poll(() => ui.count({ css: frame("Untitled") })).toBe(0);
  await expect.poll(onDisk("Untitled"), { message: "Untitled.tid is removed" }).toBeUndefined();
  await expect
    .poll(() => onDisk("$:/TiddlyTrash")()?.text ?? "", { message: "the trash store keeps a copy" })
    .toContain("Buy oat milk");
  await capture(app.page, "tiddlers-03-trashed", ["No 'Untitled' tiddler is left in the story river."]);
});

test("renaming a note moves its file and keeps it open", async () => {
  const ui = wiki(app.page);
  await newNote(ui);
  await expect.poll(() => ui.count({ css: frame("Untitled") })).toBe(1);
  await ui.fill({ css: `${frame("Untitled")} .tc-title` }, "Shopping list");
  await ui.press("Enter");
  await expect.poll(() => ui.count({ css: frame("Shopping list") }), { message: "the renamed note is open" }).toBe(1);
  await expect.poll(onDisk("Shopping list"), { message: "Shopping list.tid is written" }).toBeTruthy();
  await expect.poll(onDisk("Untitled"), { message: "Untitled.tid is removed" }).toBeUndefined();
  expect(await ui.count({ css: frame("Untitled") })).toBe(0);
  await capture(app.page, "tiddlers-04-renamed", [
    "The open note's title reads 'Shopping list'.",
    "No 'Untitled' or missing-tiddler frame is left in the story river.",
  ]);
});

test("a renamed note can be renamed again", async () => {
  const ui = wiki(app.page);
  await ui.fill({ css: `${frame("Shopping list")} .tc-title` }, "Groceries");
  await ui.press("Enter");
  await expect.poll(() => ui.count({ css: frame("Groceries") }), { message: "the renamed note is open" }).toBe(1);
  await expect.poll(onDisk("Groceries"), { message: "Groceries.tid is written" }).toBeTruthy();
  await expect.poll(onDisk("Shopping list"), { message: "Shopping list.tid is removed" }).toBeUndefined();
});

test("renaming onto an existing title changes nothing", async () => {
  const ui = wiki(app.page);
  const gettingStarted = onDisk("GettingStarted")()?.text;
  await ui.fill({ css: `${frame("Groceries")} .tc-title` }, "GettingStarted");
  await ui.press("Enter");
  await expect.poll(() => ui.text({ css: `${frame("Groceries")} .tc-title` })).toBe("Groceries");
  expect(onDisk("GettingStarted")()?.text, "GettingStarted.tid keeps its text").toBe(gettingStarted);
  expect(onDisk("Groceries")(), "Groceries.tid stays").toBeTruthy();
});
