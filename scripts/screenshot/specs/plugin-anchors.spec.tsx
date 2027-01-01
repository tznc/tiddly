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
  await page.addInitScript(
    (name) => {
      window.name = name;
      window.addEventListener("message", (event) => {
        if (event.data?.type === "tiddly:preview-result")
          (window as unknown as { __result: unknown }).__result = event.data;
      });
    },
    JSON.stringify({ id: 1, open: null, packs: [pack], seed: [{ title: "Habits", text: "Habit grid" }] }),
  );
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

const boardPack = {
  title: "$:/plugins/user/review-column",
  type: "application/json",
  "plugin-type": "plugin",
  text: JSON.stringify({
    tiddlers: {
      "$:/plugins/user/review-column/column": {
        tags: "$:/tags/tiddly/anchor/board-columns",
        text: '<section class="review-column"><h3>In review</h3><$list filter="[tag[$:/tags/AgentTask]contains:agent-labels[review]]"><div class="review-card"><$link/></div></$list></section>',
      },
      "$:/plugins/user/review-column/styles": {
        type: "text/css",
        tags: "$:/tags/Stylesheet",
        text: ".review-column { background: color-mix(in oklab, var(--primary) 12%, transparent); border-radius: var(--radius-md); padding: 8px; font-size: 12px; }\n.review-column h3 { margin: 0 0 8px; font-size: 12px; font-weight: 500; }\n.review-card { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 8px; }",
      },
    },
  }),
};

it("adds a plugin column to the agent board", async () => {
  const browser = await screenshotBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const seed = [
    {
      title: "Write release notes",
      tags: "$:/tags/AgentTask",
      "agent-status": "todo",
      "agent-labels": "review",
      "agent-brief": "Draft notes",
    },
    { title: "Fix sync bug", tags: "$:/tags/AgentTask", "agent-status": "done", "agent-brief": "Fix it" },
  ];
  await page.addInitScript(
    (name) => {
      window.name = name;
      window.addEventListener("message", (event) => {
        if (event.data?.type === "tiddly:preview-result")
          (window as unknown as { __result: unknown }).__result = event.data;
      });
    },
    JSON.stringify({ id: 2, open: "$:/plugins/tiddly-app-ai/ui/BoardView", packs: [boardPack], seed }),
  );
  await page.goto(`${pathToFileURL(join(process.cwd(), "public", "wiki", "index.html")).href}?preview=1`);
  await page.waitForFunction(() => (window as unknown as { __result?: unknown }).__result, null, { timeout: 30000 });

  expect(await page.locator('[data-tiddly-anchor="board-columns"] .review-card').first().textContent()).toBe(
    "Write release notes",
  );
  writeCapture("plugin-anchors-02-board-column", await page.screenshot(), [
    "The agent board shows the four built-in columns plus a fifth 'In review' column at the right, the same width as the others.",
    "The 'In review' column lists the card 'Write release notes'.",
  ]);
  await page.close();
}, 60000);
