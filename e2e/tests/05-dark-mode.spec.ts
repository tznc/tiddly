import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { button, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";

const app = useApp("dark-mode");

const isDark = () => wiki(app.page).eval<boolean>("return doc.documentElement.classList.contains('dark');");
const background = () =>
  wiki(app.page).eval<string>("return win.getComputedStyle(doc.querySelector('.tc-page-container')).backgroundColor;");

test.beforeAll(async () => {
  await openNewWiki(app, "dark-mode");
});

test("the header button switches to dark and back", async () => {
  const ui = wiki(app.page);
  expect(await isDark()).toBe(false);
  const light = await background();

  await ui.click(button("Switch to dark"));
  await expect.poll(isDark).toBe(true);
  await expect.poll(() => ui.count(button("Switch to light"))).toBe(1);
  expect(await background()).not.toBe(light);
  await capture(app.page, "dark-mode-01-dark", [
    "The whole wiki uses the dark palette: dark sidebar, river and inspector.",
    "Text stays readable on the dark background.",
  ]);

  await ui.click(button("Switch to light"));
  await expect.poll(isDark).toBe(false);
  expect(await background()).toBe(light);
});
