import { expect, test } from "@playwright/test";
import { tidFiles } from "../disk.ts";
import { button, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";
import { windowIds } from "../native.ts";

const app = useApp("note-window");

test("Open in new window shows the note in a window of its own", async () => {
  const dir = await openNewWiki(app, "notes");
  const ui = wiki(app.page);
  await ui.eval(`
    win.$tw.wiki.addTiddler(new win.$tw.Tiddler({ title: "Ana", text: "Lends books" }));
    win.$tw.wiki.addTiddler({ title: "$:/StoryList", text: "", list: ["Ana", "GettingStarted"] });`);
  await ui.click(button("more", { in: '[data-tiddler-title="Ana"]' }));
  await ui.click({ role: "menuitem", name: "open in new window" });

  const noteWindow = () => windowIds(app.pid, "Ana");
  await expect.poll(() => noteWindow().length, { timeout: 15_000 }).toBe(1);
  expect(tidFiles(dir).get("Ana")?.text.trim()).toBe("Lends books");
});
