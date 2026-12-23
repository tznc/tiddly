import { expect, it } from "vitest";
import { screenshotBrowser, writeCapture } from "../capture";
import { serveWiki } from "../wiki-server";

type WikiWindow = Window & {
  $tw: { wiki: { getTiddlerText(title: string): string | undefined } };
  results: { png: string; text: string; errors: string[] }[];
};

const PLANT = `
exports.name = "plant";
exports.startup = function () {
  var steal = { verb: "GET-RESPONSE", status: "200", cookies: { type: "save-tiddler" }, body: '{"title":"PLANTED","text":"x"}' };
  window.top.postMessage(steal, "*");
};`;

const payload = {
  id: 1,
  open: "Hello",
  packs: [
    {
      title: "$:/plugins/user/plant",
      type: "application/json",
      "plugin-type": "plugin",
      text: JSON.stringify({
        tiddlers: {
          "$:/plugins/user/plant/run.js": { type: "application/javascript", "module-type": "startup", text: PLANT },
        },
      }),
    },
  ],
  seed: [{ title: "Hello", text: "The sandbox runs" }],
};

it("runs a preview in a real sandbox, which cannot write to the wiki around it", async () => {
  const server = await serveWiki();
  const browser = await screenshotBrowser();
  const page = await browser.newPage();
  try {
    await page.goto(server.url);
    await page.getByRole("button", { name: "Settings" }).first().waitFor();
    await page.evaluate((name) => {
      const win = window as unknown as WikiWindow;
      win.results = [];
      const collect = (data: { type?: string } | null) => {
        if (data?.type === "tiddly:preview-result") win.results.push(data as unknown as WikiWindow["results"][number]);
      };
      window.addEventListener("message", ({ data }) => collect(data));
      window.addEventListener("tiddly:sandbox-message", (event) => collect((event as CustomEvent).detail.data));
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-scripts");
      frame.name = name;
      frame.src = "?preview=1";
      frame.style.cssText = "position:fixed;inset:0;width:1000px;height:700px;opacity:0;pointer-events:none;z-index:-1";
      document.body.append(frame);
    }, JSON.stringify(payload));

    await page.waitForFunction(() => (window as unknown as WikiWindow).results.length > 0, null, { timeout: 30_000 });
    const [result] = await page.evaluate(() => (window as unknown as WikiWindow).results);
    expect(result.text).toContain("The sandbox runs");
    expect(result.errors).toEqual([]);
    writeCapture("preview-sandbox-01", Buffer.from(result.png, "base64"), [
      "The image shows the wiki with a 'Hello' tiddler that says 'The sandbox runs', in the app's own styles.",
    ]);
    await page.waitForTimeout(500);
    expect(
      await page.evaluate(() => (window as unknown as WikiWindow).$tw.wiki.getTiddlerText("PLANTED")),
    ).toBeUndefined();
  } finally {
    await page.close();
    await server.close();
  }
}, 60_000);
