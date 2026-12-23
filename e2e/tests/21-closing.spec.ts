import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { tidFiles } from "../disk.ts";
import { button, shell, wiki } from "../dom.ts";
import { openNewWiki, wikiReady } from "../flows.ts";
import { launch, stop, type App, type Running, handle } from "../harness.ts";
import { appWindows, quit, reload } from "../native.ts";

let running: Running | undefined;
const app: App = handle(() => running);

const addNote = (title: string) =>
  wiki(app.page).eval(
    `win.$tw.wiki.addTiddler(new win.$tw.Tiddler({ title: ${JSON.stringify(title)}, text: "late" }));`,
  );

test.beforeEach(async () => {
  running = await launch("closing");
});

test.afterEach(() => stop(running));

const waitForExit = (ms: number) =>
  expect.poll(() => running?.proc.exitCode, { message: "the app exits", timeout: ms }).toBe(0);

test("quitting saves a note added just before", async () => {
  const dir = await openNewWiki(app, "quit");
  await addNote("Late");
  await quit(app.pid);
  await waitForExit(8000);
  expect(tidFiles(dir).get("Late")?.text.trim()).toBe("late");
});

test("reloading saves a note added just before", async () => {
  const dir = await openNewWiki(app, "reload");
  await addNote("Late");
  await app.page.evaluate("window.beforeReload = true");
  await reload(app.pid);
  await expect.poll(() => app.page.evaluate("window.beforeReload === true")).toBe(false);
  expect(tidFiles(dir).has("Late")).toBe(true);
  await wikiReady(app, dir);
});

test("a failed save keeps the window open until the user closes it anyway", async () => {
  await openNewWiki(app, "failing");
  await wiki(app.page).eval(
    `win.__TW_TAURI_BRIDGE__.tw_put_tiddler = function () { return Promise.reject(new Error("disk full")); };`,
  );
  await addNote("Late");
  await quit(app.pid);
  await expect.poll(() => app.page.evaluate<string>("document.body.innerText")).toContain("disk full");
  await new Promise((resolve) => setTimeout(resolve, 6000));
  await capture(app.page, "closing-01-save-failed", [
    "A message says that the last changes are not saved and names the reason, 'disk full'.",
    "It offers 'Close anyway' and 'Cancel'.",
  ]);
  expect(appWindows(app.pid)).toHaveLength(1);
  const click = shell(app.page).click(button("Close anyway"));
  click.catch(() => {});
  await waitForExit(8000);
});

test("a page that hangs cannot keep the app open", async () => {
  await openNewWiki(app, "hanging");
  void app.page.evaluate("setTimeout(function () { for (;;) {} }, 100)").catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await quit(app.pid);
  await waitForExit(12_000);
});
