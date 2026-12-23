import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserContextOptions, Page } from "playwright-core";
import { expect, it } from "vitest";
import { screenshotBrowser, writeCapture } from "../capture";

type Fields = Record<string, string>;
type TwWindow = typeof globalThis & {
  $tw: {
    Tiddler: new (fields: Record<string, unknown>) => unknown;
    wiki: { addTiddler(tiddler: unknown): void; getTiddlerText(title: string): string };
  };
};

const NOTES: Fields[] = [
  { title: "Short", text: "Buy oat milk" },
  { title: "Empty", text: "" },
  { title: "Long", text: Array.from({ length: 40 }, (_, line) => `Paragraph ${line + 1}`).join("\n\n") },
  { title: "Table", text: "|!Name |!Qty |\n|Oats |2 |" },
  { title: "Code", text: "```js\nconsole.log(1)\n```" },
  { title: "Markdown", type: "text/x-markdown", text: "Buy oat milk" },
  { title: "Draft of 'Org'", "draft.of": "Org", "draft.title": "Org", type: "text/x-org", text: "* Plan" },
];

const SCREENS: Record<string, BrowserContextOptions> = {
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
  tablet: { viewport: { width: 815, height: 899 }, hasTouch: true, isMobile: true },
  desktop: { viewport: { width: 1280, height: 800 } },
};

const SPOTS = ["top edge", "left edge", "right edge", "bottom edge", "under the text"] as const;

async function openWiki(screen: BrowserContextOptions): Promise<Page> {
  const context = await (await screenshotBrowser()).newContext(screen);
  const page = await context.newPage();
  await page.goto(pathToFileURL(join(process.cwd(), "public", "wiki", "index.html")).href);
  await page.waitForSelector(".tb", { timeout: 30_000 });
  await page.evaluate(() => {
    const { wiki, Tiddler } = (window as unknown as TwWindow).$tw;
    wiki.addTiddler(new Tiddler({ title: "$:/config/AnimationDuration", text: "0" }));
  });
  return page;
}

async function openNote(page: Page, note: Fields): Promise<void> {
  await page.evaluate((fields) => {
    const { wiki, Tiddler } = (window as unknown as TwWindow).$tw;
    wiki.addTiddler(new Tiddler({ title: "$:/StoryList", list: [] }));
    wiki.addTiddler(new Tiddler(fields));
    wiki.addTiddler(new Tiddler({ title: "Next note", text: "Room to scroll the first card clear of the dock" }));
  }, note);
  await page.waitForSelector(".tc-tiddler-frame", { state: "detached" });
  await page.evaluate((title) => {
    const { wiki, Tiddler } = (window as unknown as TwWindow).$tw;
    wiki.addTiddler(new Tiddler({ title: "$:/StoryList", list: [title, "Next note"] }));
  }, note.title);
  await page.waitForSelector(`[data-tiddler-title="${note.title}"] :is(.ProseMirror, .cm-content)`);
}

async function pressInsideCard(page: Page, spot: (typeof SPOTS)[number], touch: boolean): Promise<void> {
  const [x, y] = await page.evaluate((where) => {
    const card = document.querySelector(".tc-tiddler-body, .tiddly-org-source") as HTMLElement;
    card.style.scrollMargin = "140px";
    card.scrollIntoView({ block: where === "top edge" ? "start" : "end" });
    const { left, right, top, bottom } = card.getBoundingClientRect();
    const textEnd =
      card.querySelector(":is(.ProseMirror, .cm-content) > :last-child")?.getBoundingClientRect().bottom ?? top;
    const center = (left + right) / 2;
    return {
      "top edge": [center, top + 4],
      "left edge": [left + 4, bottom - 50],
      "right edge": [right - 4, bottom - 50],
      "bottom edge": [center, bottom - 4],
      "under the text": [center, (textEnd + bottom) / 2],
    }[where];
  }, spot);
  await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
}

const noteText = (page: Page, title: string) =>
  page.evaluate((name) => (window as unknown as TwWindow).$tw.wiki.getTiddlerText(name), title);

for (const [name, screen] of Object.entries(SCREENS)) {
  it(`starts editing from any empty spot in the card on a ${name}`, async () => {
    const page = await openWiki(screen);
    const missed: string[] = [];
    for (const note of NOTES) {
      for (const spot of SPOTS) {
        await openNote(page, note);
        await pressInsideCard(page, spot, Boolean(screen.hasTouch));
        await page.keyboard.type("Zq");
        await page.waitForTimeout(300);
        if (!(await noteText(page, note.title)).includes("Zq")) missed.push(`${note.title}: ${spot}`);
      }
    }
    expect(missed).toEqual([]);
    await openNote(page, NOTES[0]);
    await pressInsideCard(page, "under the text", Boolean(screen.hasTouch));
    writeCapture(`editor-click-area-${name}`, await page.screenshot(), [
      "The toolbar shows above the note's bordered card after a press below its one line of text.",
      "The text sits inside the card's border with even padding.",
    ]);
    await page.context().close();
  }, 240_000);
}

it("keeps a read-only note read-only", async () => {
  const page = await openWiki(SCREENS.desktop);
  await openNote(page, { title: "Locked", text: "Buy oat milk", "editor.readonly": "yes" });
  await pressInsideCard(page, "under the text", false);
  await page.keyboard.type("Zq");
  await page.waitForTimeout(300);
  expect(await noteText(page, "Locked")).toBe("Buy oat milk");
  expect(await page.evaluate(() => document.activeElement?.closest(".ProseMirror"))).toBeNull();
  await page.context().close();
}, 60_000);
