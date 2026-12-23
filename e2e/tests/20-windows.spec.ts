import { expect, test } from "@playwright/test";
import { tidFiles } from "../disk.ts";
import { button, shell, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";
import { appWindows, chooseFolder, menu, windowIds } from "../native.ts";

const app = useApp("windows");

const openFoldersMainFirst = () =>
  app.page.evaluate<string[]>(`(async () => {
    const { invoke } = window.__TAURI_INTERNALS__;
    const labels = (await invoke("plugin:webview|get_all_webviews")).map((view) => view.label);
    const others = labels.filter((label) => label !== "main");
    const states = ["main", ...others].map((windowLabel) => invoke("get_shared_app_state", { windowLabel }));
    return (await Promise.all(states)).map((state) => state.currentWiki?.rootPath);
  })()`);

test("File > Open changes the wiki of its own window only", async () => {
  const first = await openNewWiki(app, "first");
  const [main] = appWindows(app.pid);
  const second = app.folder("second");
  await menu(app.pid, 1, 1);
  await chooseFolder(app.pid, second);
  await expect.poll(openFoldersMainFirst, { timeout: 15_000 }).toEqual([first, second]);

  await expect.poll(() => appWindows(app.pid).length).toBe(2);
  const third = app.folder("third");
  await menu(
    app.pid,
    1,
    0,
    appWindows(app.pid).find((id) => id !== main),
  );
  await chooseFolder(app.pid, third);
  await expect.poll(openFoldersMainFirst, { timeout: 15_000 }).toEqual([first, third]);
});

test("File > Settings opens in its own window only", async () => {
  const [main, second] = appWindows(app.pid);
  const settings = () => shell(app.page).count({ role: "dialog" });
  await menu(app.pid, 1, 6, second);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  expect(await settings()).toBe(0);
  await menu(app.pid, 1, 6, main);
  await expect.poll(settings).toBe(1);
});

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
