import { createClient } from "@supabase/supabase-js";
import { render } from "@testing-library/react";
import type { Page } from "playwright-core";
import { afterAll, beforeEach, expect, inject, it, vi } from "vitest";

import App from "../../src/App";
import { twPutTiddler, type TwFields } from "../../src/lib/api";
import { publishWiki, unpublishWiki, type PublishDeps, type PublishMode } from "../../src/publish/client";
import { listPublished, supabasePublishDeps } from "../../src/publish/deps";
import type { Tw } from "../../src/publish/site";
import { R2_ENDPOINT } from "../../supabase/functions/publish/index";
import { TestWiki } from "../../tests/test-utils";
import { closeScreenshotBrowser, screenshotBrowser } from "../screenshot/capture";

vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: vi.fn(async () => null),
  onOpenUrl: vi.fn(async () => () => {}),
}));

const { backend, pub, key } = inject("replica");
const SECRET = "the spare key is under the mat";
const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const NOTES: TwFields[] = [
  { title: "$:/SiteTitle", text: "River Lab" },
  { title: "$:/DefaultTiddlers", text: "Home" },
  { title: "Home", text: `Water ''samples''. [img[${PIXEL}]] [[Field Notes]] [[Über uns]] [[Diary]] {{Diary}}` },
  { title: "Field Notes", type: "text/x-markdown", text: "**High** water on Monday." },
  { title: "Über uns", text: "We measure rivers." },
  { title: "Diary", tags: "private", text: SECRET },
];

const assertLocal = (url: string) => {
  if (new URL(url).hostname !== "127.0.0.1") throw new Error(`the local replica refused ${url}`);
};

const nodeFetch = globalThis.fetch;
beforeEach(() => {
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input), backend).href;
    assertLocal(url);
    return nodeFetch(url, init);
  });
});

const client = createClient(backend, key, { auth: { persistSession: false, autoRefreshToken: false } });
let iframe: HTMLIFrameElement | null = null;
const uploaded: { url: string; body: string }[] = [];
const appDeps = supabasePublishDeps(client, () => iframe);
const deps: PublishDeps = {
  ...appDeps,
  upload: async (files) => {
    files.forEach((f) => assertLocal(f.url));
    uploaded.push(...files);
    return appDeps.upload(files);
  },
};

const wiki = new TestWiki();
const openWiki = async () => {
  if (iframe) return;
  render(<App />);
  ({ iframe } = await wiki.open());
  for (const note of NOTES) await twPutTiddler(note.title, note);
};

const publish = async (slug: string, mode: PublishMode) => {
  const { url } = await publishWiki(deps, { slug, mode, excludeTags: ["private"] });
  expect(url).toBe(`https://pub.tiddly.app/alice/${slug}/`);
  return pub + new URL(url).pathname;
};

const readInChromium = async (check: (page: Page) => Promise<void>) => {
  const context = await (await screenshotBrowser()).newContext();
  const problems: string[] = [];
  await context.route(
    (url) => url.origin !== pub,
    (route) => {
      problems.push(`request to ${route.request().url()}`);
      return route.abort();
    },
  );
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(error.message));
  await check(page);
  await context.close();
  expect(problems).toEqual([]);
};

const expectImagesLoaded = async (page: Page) => {
  const widths = await page
    .locator("img")
    .evaluateAll((all) => all.map((img) => (img as HTMLImageElement).naturalWidth));
  expect(widths).toEqual([1]);
};

afterAll(async () => {
  wiki.disposeWikiShellIframe();
  await closeScreenshotBrowser();
});

it("publishes web pages, replaces them on republish and takes them down", async () => {
  await openWiki();
  const site = await publish("pages", "static");

  await readInChromium(async (page) => {
    await page.goto(site);
    expect(await page.title()).toBe("River Lab");
    expect(await page.locator("article strong").innerText()).toBe("samples");
    await expectImagesLoaded(page);
    expect(await page.content()).not.toContain(SECRET);
    expect(await page.getByRole("link", { name: "Diary" }).count()).toBe(0);

    await page.locator("article").getByRole("link", { name: "Field Notes" }).click();
    await page.waitForURL(`${site}field-notes/`);
    expect(await page.locator("article strong").innerText()).toBe("High");

    await page.goto(site);
    await page.locator("nav").getByRole("link", { name: "Über uns" }).click();
    await page.getByText("We measure rivers.").waitFor();

    expect((await page.goto(`${site}diary/`))?.status()).toBe(404);
    expect(await page.getByRole("heading").innerText()).toBe("Page not found");
  });

  await twPutTiddler("Home", { title: "Home", text: "Second edition." });
  expect(await publish("pages", "static")).toBe(site);
  expect(await listPublished(client)).toMatchObject([{ slug: "pages", mode: "static", live: true }]);
  await readInChromium(async (page) => {
    await page.goto(site);
    await page.getByText("Second edition.").waitFor();
  });

  await unpublishWiki(deps, "pages");
  expect(await listPublished(client)).toEqual([]);
  expect((await fetch(site)).status).toBe(404);
  expect(await (await fetch(`${backend}/s3/tiddly-pub/?list-type=2&prefix=`)).text()).not.toContain("<Key>");
  await twPutTiddler("Home", NOTES[2]);
});

it("publishes an interactive wiki that runs in the browser", async () => {
  await openWiki();
  const site = await publish("wiki", "interactive");

  await readInChromium(async (page) => {
    await page.goto(site);
    await page.getByText("Water samples.").waitFor();
    await expectImagesLoaded(page);
    const titles = await page.evaluate(() =>
      (window as unknown as { $tw: Tw }).$tw.wiki.filterTiddlers("[!is[system]]"),
    );
    expect(titles).toEqual(expect.arrayContaining(["Home", "Field Notes", "Über uns"]));
    expect(titles).not.toContain("Diary");
    expect(await page.content()).not.toContain(SECRET);

    await page.getByRole("link", { name: "Field Notes" }).first().click();
    await page.getByText("High water on Monday.").waitFor();
  });
  await unpublishWiki(deps, "wiki");
});

it("never sends private notes, and refuses a production address", async () => {
  expect(uploaded.length).toBeGreaterThan(0);
  expect(uploaded.filter((f) => f.body.includes(SECRET))).toEqual([]);

  const file = { url: `${R2_ENDPOINT}/tiddly-pub/x`, body: "x", contentType: "text/html" };
  await expect(deps.upload([file])).rejects.toThrow("the local replica refused");
  await expect(fetch("https://pub.tiddly.app/")).rejects.toThrow("the local replica refused");
});
