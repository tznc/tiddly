import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { screenshotBrowser, writeCapture } from "../capture";

const WIDGET = `
var Widget = require("$:/core/modules/widgets/widget.js").widget;
function HabitsGrid(parseTreeNode, options) { this.initialise(parseTreeNode, options); }
HabitsGrid.prototype = new Widget();
HabitsGrid.prototype.render = function (parent, nextSibling) {
  this.parentDomNode = parent;
  var node = this.document.createElement("div");
  node.className = "habits-grid";
  node.textContent = "Drink water: done, done, missed";
  parent.insertBefore(node, nextSibling);
  this.domNodes.push(node);
};
exports["habits-grid"] = HabitsGrid;
`;

const payload = {
  id: 1,
  open: "Habits",
  packs: [
    {
      title: "$:/plugins/user/habits",
      type: "application/json",
      "plugin-type": "plugin",
      text: JSON.stringify({
        tiddlers: {
          "$:/plugins/user/habits/widget.js": { type: "application/javascript", "module-type": "widget", text: WIDGET },
          "$:/plugins/user/habits/styles": {
            type: "text/css",
            tags: "$:/tags/Stylesheet",
            text: ".habits-grid{font-size:28px;color:#c2410c;padding:24px;border:3px solid #c2410c;border-radius:12px}",
          },
        },
      }),
    },
  ],
  seed: [{ title: "Habits", text: "<$habits-grid/>" }],
};

it("boots a draft pack in the preview wiki and returns a rendered PNG", async () => {
  const browser = await screenshotBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript((name) => {
    window.name = name;
    window.addEventListener("message", (event) => {
      if (event.data?.type === "tiddly:preview-result")
        (window as unknown as { __result: unknown }).__result = event.data;
    });
  }, JSON.stringify(payload));
  const wiki = pathToFileURL(join(process.cwd(), "public", "wiki", "index.html")).href;
  await page.goto(`${wiki}?preview=1`);
  const handle = await page.waitForFunction(() => (window as unknown as { __result?: unknown }).__result, null, {
    timeout: 30000,
  });
  const result = (await handle.jsonValue()) as { png: string | null; errors: string[]; text: string };
  await page.close();

  expect(result.text).toContain("Drink water: done, done, missed");
  expect(result.png).toBeTruthy();
  writeCapture("plugin-preview-01-draft", Buffer.from(result.png as string, "base64"), [
    "The image is a rendering of the wiki with a 'Habits' tiddler open.",
    "The tiddler shows 'Drink water: done, done, missed' in large orange text inside an orange rounded box.",
  ]);
}, 60000);
