import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { button, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";

const app = useApp("palette");
const input = { css: "[cmdk-input]" };

test.beforeAll(async () => {
  await openNewWiki(app, "palette");
});

test("Ctrl+K opens the command menu and Escape closes it", async () => {
  const ui = wiki(app.page);
  await ui.press("Control+k");
  await expect.poll(() => ui.count({ role: "dialog", name: "Command Menu" })).toBe(1);
  await expect.poll(() => ui.count({ role: "option", name: "New note" })).toBe(1);
  await capture(app.page, "palette-01-open", [
    "The command menu is open over the wiki with a search field.",
    "It lists the actions 'New note' and 'New journal'.",
  ]);
  await ui.press("Escape");
  await expect.poll(() => ui.count({ role: "dialog", name: "Command Menu" })).toBe(0);
});

test("the search box sits in the centre of the window", async () => {
  const offset = await wiki(app.page).eval<number>(
    `var box = doc.querySelector('.tb-search').getBoundingClientRect();
     return Math.abs((box.left + box.right) / 2 - win.innerWidth / 2);`,
  );
  expect(offset).toBeLessThanOrEqual(1);
});

test("searching jumps to a matching tiddler", async () => {
  const ui = wiki(app.page);
  await ui.click(button("Open command menu"));
  await ui.fill(input, "Getting");
  await expect.poll(() => ui.count({ role: "option", name: /^GettingStarted/ })).toBe(1);
  await capture(app.page, "palette-02-search", [
    "The search field reads 'Getting'.",
    "'GettingStarted' is listed under Notes.",
  ]);
  await ui.click({ role: "option", name: /^GettingStarted/ });
  await expect.poll(() => ui.count({ role: "dialog", name: "Command Menu" })).toBe(0);
  await expect.poll(() => ui.text({ css: ".tb-crumb" })).toBe("GettingStarted");
});

test("the New note action creates and opens a note", async () => {
  const ui = wiki(app.page);
  await ui.press("Control+k");
  await ui.click({ role: "option", name: "New note" });
  await expect.poll(() => ui.count({ css: '.tc-tiddler-frame[data-tiddler-title="Untitled"]' })).toBe(1);
  await expect.poll(() => ui.count({ role: "dialog", name: "Command Menu" })).toBe(0);
});
