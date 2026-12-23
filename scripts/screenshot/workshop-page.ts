import type { FrameLocator, Locator, Page } from "playwright-core";
import { expect } from "vitest";
import { screenshotBrowser, writeCapture } from "./capture";
import { serveWiki } from "./wiki-server";

type Tiddlers = Record<string, string>[];
type ShellCalls = { packs: Record<string, string>[]; reviews: string[] };
type WikiWindow = Window & {
  shellCalls?: ShellCalls;
  __TW_TAURI_BRIDGE__?: {
    tw_get_status: () => Promise<never>;
    tw_put_tiddler: (title: string, fields: Record<string, string>) => Promise<void>;
    can_turn_on_plugins: () => boolean;
  };
  __TIDDLY_BOOT_PLUGINS__?: Record<string, string>[];
  appErrors: string[];
  $tw: {
    preloadTiddlers?: Tiddlers;
    wiki: {
      getTiddlerText(title: string): string | undefined;
      filterTiddlers(filter: string): string[];
      addTiddler(fields: object): void;
    };
  };
};

export interface WorkshopQa {
  page: Page;
  /** The sandboxed frame the plugin runs in. */
  preview: FrameLocator;
  editor: Locator;
  console: Locator;
  /** Errors in the wiki itself. A plugin must never cause one. */
  appErrors: () => Promise<string[]>;
  create: (name: string) => Promise<void>;
  /** Replaces the code, as a paste does. */
  write: (source: string) => Promise<void>;
  drop: (files: { name: string; type?: string; base64: string }[]) => Promise<void>;
  /** Marks the saved plugins as approved and running, as a reboot after the review does. */
  approve: () => Promise<void>;
  /** The saved draft. */
  draft: (slug: string) => Promise<Record<string, unknown>>;
  /** Titles in the user's own wiki. */
  titles: (filter: string) => Promise<string[]>;
  /** Stands in for the app shell, and answers with what it was asked to do. The web app cannot turn plugins on. */
  shell: (canTurnOn?: boolean) => Promise<ShellCalls>;
  shot: (name: string, expectations: string[]) => Promise<void>;
  close: () => Promise<void>;
}

type Options = { width?: number; dark?: boolean; tiddlers?: Tiddlers };

/** Opens the built wiki in Chromium with the workshop on screen. The preview frame needs a real browser. */
const openWorkshop = async ({ width = 1440, dark = false, tiddlers = [] }: Options): Promise<WorkshopQa> => {
  const server = await serveWiki();
  const browser = await screenshotBrowser();
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: dark ? "dark" : "light",
  });
  page.setDefaultTimeout(15_000);
  await page.addInitScript((preload) => {
    if (window.parent !== window) return;
    const win = window as unknown as WikiWindow;
    win.$tw = win.$tw ?? Object.create(null);
    win.$tw.preloadTiddlers = preload;
    win.appErrors = [];
    window.addEventListener("error", ({ message }) => win.appErrors.push(message));
    window.addEventListener("unhandledrejection", ({ reason }) => win.appErrors.push(String(reason)));
  }, tiddlers);
  await page.goto(server.url);
  const button = page.getByRole("button", { name: "Workshop view" });
  await page.getByRole("button", { name: "Settings" }).first().waitFor();
  if (await button.isVisible()) await button.click();

  const preview = page.frameLocator("iframe[aria-label='Plugin preview']");
  const editor = page.getByRole("textbox", { name: "Plugin code" });
  return {
    page,
    preview,
    editor,
    console: page.getByRole("log"),
    appErrors: () => page.evaluate(() => (window as unknown as WikiWindow).appErrors),
    create: async (name) => {
      await page.getByLabel("New plugin").fill(name);
      await page.getByRole("button", { name: "Create plugin" }).click();
      await page.getByText("Starting the preview…").waitFor({ state: "detached" });
    },
    write: async (source) => {
      await editor.fill(source);
    },
    drop: async (files) => {
      const dataTransfer = await page.evaluateHandle((dropped) => {
        const transfer = new DataTransfer();
        for (const { name, type, base64 } of dropped) {
          const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
          transfer.items.add(new File([bytes], name, { type }));
        }
        return transfer;
      }, files);
      const target = page.getByRole("region", { name: "Plugin workshop" });
      for (const event of ["dragenter", "dragover", "drop"]) await target.dispatchEvent(event, { dataTransfer });
    },
    approve: () =>
      page.evaluate(() => {
        const win = window as unknown as WikiWindow;
        win.__TIDDLY_BOOT_PLUGINS__ = win.shellCalls?.packs.slice(-1);
      }),
    draft: async (slug) => {
      const text = await page.evaluate(
        (title) => (window as unknown as WikiWindow).$tw.wiki.getTiddlerText(title),
        `$:/config/Tiddly/Workshop/${slug}`,
      );
      return JSON.parse(text ?? "null");
    },
    titles: (filter) =>
      page.evaluate((text) => (window as unknown as WikiWindow).$tw.wiki.filterTiddlers(text), filter),
    shell: (canTurnOn = true) =>
      page.evaluate((can) => {
        const win = window as unknown as WikiWindow;
        if (!win.shellCalls) {
          const calls: ShellCalls = { packs: [], reviews: [] };
          win.shellCalls = calls;
          win.__TW_TAURI_BRIDGE__ = {
            // The wiki asks this first, and does not sync until it has an answer.
            tw_get_status: () => new Promise(() => {}),
            can_turn_on_plugins: () => can,
            tw_put_tiddler: async (_title, fields) => {
              calls.packs.push(fields);
              win.$tw.wiki.addTiddler(fields);
            },
          };
          window.addEventListener("message", ({ data }) => {
            if (data?.type === "tiddly:review-plugin") calls.reviews.push(data.title);
          });
        }
        return win.shellCalls;
      }, canTurnOn),
    shot: async (name, expectations) => writeCapture(name, await page.screenshot(), expectations),
    close: async () => {
      await page.close();
      await server.close();
    },
  };
};

/** A test body that gets its own browser page, and fails when an error reached the wiki around the workshop. */
export const withWorkshop =
  (run: (qa: WorkshopQa) => Promise<void>, options: Options = {}) =>
  async () => {
    const qa = await openWorkshop(options);
    try {
      await run(qa);
      expect(await qa.appErrors()).toEqual([]);
    } finally {
      await qa.close();
    }
  };
