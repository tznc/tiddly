import { expect, type Page, test } from "@playwright/test";

const ran = (name: string) => `try{top.__ran.push("${name} got " + typeof top.__TAURI_INTERNALS__.invoke)}catch(e){}`;

const startupModule = (code: string) => ({
  title: "$:/evil.js",
  type: "application/javascript",
  "module-type": "startup",
  text: `exports.name = "evil"; exports.synchronous = true; exports.startup = function () { ${code} };`,
});

const inFrame = (html: string) => `<iframe srcdoc="""${html}"""></iframe>`;
const script = (code: string) => `<script>${code}</script>`;
const ownWiki = `<script class='tiddlywiki-tiddler-store' type='application/json'>${JSON.stringify([
  startupModule(ran("own wiki")),
])}</script><div id='storeArea'></div>`;
const previewName = JSON.stringify({ id: 1, packs: [startupModule(ran("preview"))] });

const NOTES: Record<string, string> = {
  "frame script": inFrame(script(ran("frame script"))),
  "frame event": inFrame(`<img src=x onerror='${ran("frame event")}'>`),
  "frame link": `<iframe src="""javascript:${ran("frame link")}"""></iframe>`,
  link: `<a class="hit" href="""javascript:${ran("link")}""">Open</a>`,
  "link into frame": `<iframe name="inner"></iframe><a class="hit" target="inner" href="""javascript:${ran("link into frame")}""">Open</a>`,
  "own wiki": inFrame(`${ownWiki}<script src='CORE'></script>`),
  preview: `<iframe name="""${previewName}""" src="index.html?preview=1"></iframe>`,
  "preview object": `<object type="text/html" name="""${previewName}""" data="index.html?preview=1"></object>`,
};

type WikiWindow = Window & { $tw: { wiki: { addTiddler: (fields: Record<string, unknown>) => void } } };

const wikiFrame = async (page: Page) => {
  const element = page.locator('iframe[src*="/app/wiki/"]');
  await expect(element.contentFrame().getByText("Unsaved wiki").first()).toBeVisible({ timeout: 30_000 });
  return (await (await element.elementHandle())!.contentFrame())!;
};

/* A note is text from anywhere: an import, a shared wiki, the clipboard. */
test.describe("note-scripts", () => {
  for (const [name, text] of Object.entries(NOTES)) {
    test(`note-scripts: a note cannot run a script (${name})`, async ({ page }) => {
      await page.goto("/try/");
      const wiki = await wikiFrame(page);
      await page.evaluate(() => Object.assign(window, { __ran: [] }));
      await wiki.evaluate((source) => {
        const { $tw } = window as unknown as WikiWindow;
        const core = document.querySelector<HTMLScriptElement>("script[src]")!.src;
        $tw.wiki.addTiddler({ title: "Evil", text: source.replace("CORE", core), "tiddly-editor-skip": "yes" });
        $tw.wiki.addTiddler({ title: "$:/StoryList", list: "Evil" });
      }, text);
      const note = wiki.locator('[data-tiddler-title="Evil"]');
      await expect(note.locator("iframe, object, .hit").first()).toBeAttached();
      for (const link of await note.locator(".hit").all()) await link.click();
      await page.waitForLoadState("networkidle");
      await wiki.waitForFunction(() =>
        Array.from(document.querySelectorAll<HTMLIFrameElement>('[data-tiddler-title="Evil"] iframe')).every(
          (frame) => frame.contentDocument?.readyState === "complete",
        ),
      );
      expect(await page.evaluate(() => (window as unknown as { __ran: string[] }).__ran)).toEqual([]);
    });
  }

  test("note-scripts: another website cannot run a script by opening a plugin preview", async ({
    page,
    context,
    baseURL,
  }) => {
    await page.goto(baseURL!.replace("localhost", "127.0.0.1"));
    const payload = { id: 1, packs: [startupModule("window.__owned = true;")] };
    const opened = context.waitForEvent("page");
    await page.evaluate(
      ([url, name]) => void window.open(url, name),
      [`${baseURL}/app/wiki/index.html?preview=1`, JSON.stringify(payload)],
    );
    const wiki = await opened;
    await wiki.waitForFunction(() => "$tw" in window && document.querySelector(".tc-page-container"), null, {
      timeout: 30_000,
    });
    expect(await wiki.evaluate(() => "__owned" in window)).toBe(false);
  });
});
