import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { button, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { tidFiles } from "../disk.ts";
import { useApp } from "../harness.ts";

const app = useApp("trash");
let dir = "";
const frame = (title: string) => `.tc-tiddler-frame[data-tiddler-title="${title}"]`;

test.beforeAll(async () => {
  dir = await openNewWiki(app, "trash");
});

test("a trashed note can be restored from the Trash view", async () => {
  const ui = wiki(app.page);
  await ui.click(button("New note"));
  await ui.caretAtEnd({ css: `${frame("Untitled")} .ProseMirror` });
  await ui.type("Keep this text");
  await expect.poll(() => tidFiles(dir).get("Untitled")?.text ?? "").toContain("Keep this text");

  await ui.click(button("Move to trash", { in: frame("Untitled") }));
  await expect.poll(() => tidFiles(dir).has("Untitled")).toBe(false);

  await ui.click(button("Trash view"));
  await expect.poll(() => ui.count({ css: ".tiddly-trash-table td", text: "Untitled" })).toBe(1);
  await capture(app.page, "trash-01-view", [
    "The Trash view lists 'Untitled' with the time it was trashed.",
    "Each row has 'Restore' and 'Delete forever' buttons.",
  ]);

  await ui.click(button("Restore", { in: ".tiddly-trash-table" }));
  await expect.poll(() => ui.count({ css: ".tiddly-trash-empty" })).toBe(1);
  await expect.poll(() => tidFiles(dir).get("Untitled")?.text ?? "").toContain("Keep this text");
});
