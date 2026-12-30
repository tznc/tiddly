import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { shell, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";
import { menu } from "../native.ts";

const app = useApp("dark-mode");

const FILE_MENU = 1;
const chooseMode = (mode: "light" | "dark") => shell(app.page).click({ css: `[role=radio][value=${mode}]` });

const isDark = () => wiki(app.page).eval<boolean>("return doc.documentElement.classList.contains('dark');");
const background = () =>
  wiki(app.page).eval<string>("return win.getComputedStyle(doc.querySelector('.tc-page-container')).backgroundColor;");

const contrast = (css: string) =>
  wiki(app.page).eval<number>(`
    function rgb(c) { return (c.match(/[\\d.]+/g) || []).map(Number); }
    function lum(c) {
      var v = rgb(c).slice(0, 3).map(function (x) { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
      return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    }
    var el = doc.querySelector(${JSON.stringify(css)}), fg = win.getComputedStyle(el).color, bg = 'rgb(255, 255, 255)';
    for (var n = el; n && n.nodeType === 1; n = n.parentElement) {
      var c = win.getComputedStyle(n).backgroundColor, a = rgb(c);
      if (a.length === 3 || (a.length === 4 && a[3] === 1)) { bg = c; break; }
    }
    var l1 = lum(fg), l2 = lum(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);`);

test.beforeAll(async () => {
  await openNewWiki(app, "dark-mode");
});

test("Settings switches to dark and back", async () => {
  expect(await isDark()).toBe(false);
  const light = await background();
  const title = `.tc-tiddler-frame[data-tiddler-title="GettingStarted"] .tc-title`;
  expect(await contrast(title), "the tiddler title contrast ratio in light mode").toBeGreaterThanOrEqual(4.5);

  await menu(app.pid, FILE_MENU, 6);
  await expect.poll(() => shell(app.page).count({ role: "dialog", name: "Settings" })).toBe(1);
  await shell(app.page).click({ css: "[role=tab]", text: "Appearance" });
  await chooseMode("dark");
  await expect.poll(isDark).toBe(true);
  expect(await background()).not.toBe(light);
  expect(await contrast(title), "the tiddler title contrast ratio in dark mode").toBeGreaterThanOrEqual(4.5);
  await capture(app.page, "dark-mode-01-dark", [
    "The whole wiki uses the dark palette: dark sidebar, river and inspector.",
    "Text stays readable on the dark background.",
  ]);

  await chooseMode("light");
  await expect.poll(isDark).toBe(false);
  expect(await background()).toBe(light);
});
