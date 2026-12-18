import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { screenshotBrowser, writeCapture } from "../capture";

const pack = {
  title: "$:/plugins/user/habits",
  type: "application/json",
  "plugin-type": "plugin",
  text: JSON.stringify({
    tiddlers: {
      "$:/plugins/user/habits/nav": {
        tags: "$:/tags/tiddly/anchor/sidebar-nav",
        text: '<$link to="Habits" class="tiddly-nav-item">Habits</$link>',
      },
      "$:/plugins/user/habits/header": {
        tags: "$:/tags/tiddly/anchor/header-actions",
        text: '<span class="habits-streak">🔥 12-day streak</span>',
      },
      "$:/plugins/user/habits/styles": {
        type: "text/css",
        tags: "$:/tags/Stylesheet",
        text: '[data-tiddly-part="sidebar:zettelkasten"] { display: none; }\n.habits-streak { font-size: 12px; padding: 2px 8px; border-radius: 999px; background: var(--accent); color: var(--accent-foreground); }',
      },
    },
  }),
};

it("renders a plugin's anchor content and hides a built-in part with CSS", async () => {
  const browser = await screenshotBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript((name) => {
    window.name = name;
    window.addEventListener("message", (event) => {
      if (event.data?.type === "tiddly:preview-result") (window as unknown as { __result: unknown }).__result = event.data;
    });
  }, JSON.stringify({ id: 1, open: null, packs: [pack], seed: [{ title: "Habits", text: "Habit grid" }] }));
  await page.goto(`${pathToFileURL(join(process.cwd(), "public", "wiki", "index.html")).href}?preview=1`);
  await page.waitForFunction(() => (window as unknown as { __result?: unknown }).__result, null, { timeout: 30000 });

  expect(await page.locator('[data-tiddly-anchor="sidebar-nav"] a').textContent()).toBe("Habits");
  expect(await page.locator('[data-tiddly-part="sidebar:zettelkasten"]').isVisible()).toBe(false);
  writeCapture("plugin-anchors-01-sidebar-and-header", await page.screenshot(), [
    "The sidebar lists a 'Habits' entry after the built-in views, in the same text size and row height as the entries above it (it has no icon).",
    "The sidebar has no 'Zettelkasten' entry (hidden by the plugin's CSS).",
    "The top bar shows a '12-day streak' pill before the view controls and search.",
  ]);
  await page.close();
}, 60000);
