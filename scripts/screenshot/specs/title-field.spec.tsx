import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserContextOptions, Locator, Page } from "playwright-core";
import { expect, it } from "vitest";
import { screenshotBrowser, writeCapture } from "../capture";

type TwWindow = typeof globalThis & {
  $tw: { Tiddler: new (fields: Record<string, unknown>) => unknown; wiki: { addTiddler(tiddler: unknown): void } };
};

const LONG = "Notes from the quarterly planning meeting with the design, research and support teams";
const TITLES = ["Garden plan", "Untitled", LONG, "🌱 Garden 👩‍🌾 plan", "قائمة التسوق للأسبوع"];

const SCREENS: Record<string, BrowserContextOptions> = {
  desktop: { viewport: { width: 1280, height: 800 } },
  tablet: { viewport: { width: 815, height: 899 } },
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
};

const SPOTS = [
  "top left corner",
  "above the text",
  "end of the title row",
  "beside the date",
  "between the date and the body",
] as const;

async function openWiki(screen: BrowserContextOptions): Promise<Page> {
  const page = await (await (await screenshotBrowser()).newContext(screen)).newPage();
  await page.goto(pathToFileURL(join(process.cwd(), "public", "wiki", "index.html")).href);
  await page.waitForSelector(".tb", { timeout: 30_000 });
  return page;
}

async function openNote(page: Page, fields: Record<string, string>): Promise<void> {
  const addTiddler = (tiddler: Record<string, unknown>) =>
    page.evaluate((added) => {
      const { wiki, Tiddler } = (window as unknown as TwWindow).$tw;
      wiki.addTiddler(new Tiddler(added));
    }, tiddler);
  await addTiddler({ title: "$:/StoryList", list: [] });
  await page.waitForSelector(".tc-tiddler-frame", { state: "detached" });
  await addTiddler({ modified: "20261202090000000", text: "Sow the beans", ...fields });
  await addTiddler({ title: "$:/StoryList", list: [fields.title] });
  await page.waitForSelector(".tc-tiddler-frame .ProseMirror");
}

const boxes = (page: Page) =>
  page.evaluate(() =>
    [".tc-title", ".tc-tiddler-controls", ".tc-subtitle", ".tc-tiddler-body"].map((part) => {
      const { left, top, right, bottom } = document.querySelector(part)!.getBoundingClientRect();
      return { left, top, right, bottom };
    }),
  );

const inView = (part: Locator) =>
  part.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return top >= 0 && bottom <= innerHeight;
  });

async function press(page: Page, spot: (typeof SPOTS)[number], touch: boolean): Promise<void> {
  const [title, buttons, date, body] = await boxes(page);
  const middle = (title.left + title.right) / 2;
  const rowEnd = buttons.top < title.bottom ? buttons.left : date.right;
  const [x, y] = {
    "top left corner": [title.left + 3, title.top + 3],
    "above the text": [middle, title.top + 4],
    "end of the title row": [rowEnd - 14, title.bottom - 12],
    "beside the date": [date.right - 20, (date.top + date.bottom) / 2],
    "between the date and the body": [middle, (date.bottom + body.top) / 2],
  }[spot];
  await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
}

for (const [name, screen] of Object.entries(SCREENS)) {
  it(`edits the title from anywhere around it on a ${name}`, async () => {
    const page = await openWiki(screen);
    const missed: string[] = [];
    const moved: string[] = [];
    for (const title of TITLES) {
      for (const spot of SPOTS) {
        await openNote(page, { title });
        const atRest = await boxes(page);
        await press(page, spot, Boolean(screen.hasTouch));
        if (JSON.stringify(await boxes(page)) !== JSON.stringify(atRest)) moved.push(`${title}: ${spot}`);
        await page.keyboard.type("Zq");
        if (!(await page.locator(".tc-title").textContent())?.includes("Zq")) missed.push(`${title}: ${spot}`);
        await page.keyboard.press("Escape");
      }
    }
    expect(missed).toEqual([]);
    expect(moved).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await press(page, "above the text", Boolean(screen.hasTouch));
    writeCapture(`title-field-${name}`, await page.screenshot(), [
      "A coloured line runs under the title from its first letter to the note's buttons, or to the note's edge.",
    ]);
    await page.context().close();
  }, 240_000);
}

it("leaves the tags to the pointer", async () => {
  const page = await openWiki(SCREENS.desktop);
  await openNote(page, { title: "Garden plan", tags: "garden" });
  await page.locator(".tc-tag-label").click();
  await page.waitForSelector(".tc-tag-list-item .tc-drop-down:not([hidden])");
  expect(await page.evaluate(() => document.activeElement?.classList.contains("tc-title"))).toBe(false);
  await page.context().close();
}, 60_000);

it("shows the cursor again after Tab in a long note", async () => {
  const page = await openWiki(SCREENS.desktop);
  await openNote(page, { title: "Garden plan", text: `${"Sow the beans\n\n".repeat(80)}Then rest` });
  const lastLine = page.locator(".ProseMirror p", { hasText: "Then rest" });
  await lastLine.click();
  await page.keyboard.press("Shift+Tab");
  await expect.poll(() => inView(page.locator(".tc-title"))).toBe(true);
  expect(await inView(lastLine)).toBe(false);
  await page.keyboard.press("Tab");
  await expect.poll(() => inView(lastLine)).toBe(true);
  await page.context().close();
}, 60_000);
