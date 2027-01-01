import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, inject } from "vitest";

import { openDesktopPath, twPutTiddler } from "../src/lib/api";
import type { TwFields } from "@/src/lib/types";
import { emitEvent } from "./setup";
import { PRELOAD_SLOT } from "./wiki-page";

const randomString = () => Math.random().toString(36).substring(2, 15);

const wikiIframeHeadPreload = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "wiki-iframe-preload.js"),
  "utf8",
);

const SCREEN_QUERIES = { phone: "max-width", tablet: "1023px", desktop: "none" };

const narrowMatchMedia = (query: string) => `window.__TEST_SCREEN_QUERY__ = "${query}";
window.matchMedia = (media) => ({
  media,
  get matches() { return media.includes(window.__TEST_SCREEN_QUERY__); },
  addEventListener: (_type, listener) => window.addEventListener("resize", listener),
  removeEventListener: (_type, listener) => window.removeEventListener("resize", listener),
});`;

/** Folds, unfolds or widens a wiki that was opened as a phone or tablet. */
export const changeScreen = (iframeWin: Window, screen: keyof typeof SCREEN_QUERIES): void => {
  Object.assign(iframeWin, { __TEST_SCREEN_QUERY__: SCREEN_QUERIES[screen] });
  act(() => {
    iframeWin.dispatchEvent(new (iframeWin as unknown as typeof globalThis).Event("resize"));
  });
};

export type WikiOpenSession = {
  iframe: HTMLIFrameElement;
  iframeBody: HTMLElement;
  iframeQueries: ReturnType<typeof within>;
  iframeDoc: Document;
  iframeWin: Window;
  user: ReturnType<typeof userEvent.setup>;
};

export type CreateTiddlerOverrides = { title?: string } & Partial<TwFields>;

function createTempDir(): string {
  return mkdtempSync(join(tmpdir(), "tiddly-test-wiki-"));
}
const require = createRequire(import.meta.url);
const tauriTest = require("../src-tauri/target/index.cjs");

export const getAppState = () => tauriTest.getAppState();

type SyncedWindow = Window & {
  $tw: {
    syncer: { numTasksInProgress: number; syncFromServer(): void };
    wiki: { getTiddler(title: string): unknown };
  };
};

/**
 * Waits until `title` has synced from disk into the wiki iframe's own `$tw.wiki` --
 * i.e. the syncer's async getUpdatedTiddlers/loadTiddler sequence has caught up.
 * A tiddler written via `twPutTiddler` after `wiki.open()` is not immediately visible
 * to $tw.wiki; UI assertions that race ahead of this will flake. Use before navigating
 * to a view that reads the new tiddler.
 * Asks for a sync, as the app does on window focus: the wiki's own poll can be 60 s away.
 * It asks once the syncer is idle, because TiddlyWiki drops a request made during a sync.
 */
export const waitForTiddlerSynced = async (iframeWin: Window, title: string): Promise<void> => {
  const { syncer, wiki } = (iframeWin as SyncedWindow).$tw;
  await waitFor(() => expect(syncer.numTasksInProgress).toBe(0));
  syncer.syncFromServer();
  await waitFor(() => {
    expect(wiki.getTiddler(title)).toBeTruthy();
  });
};

/**
 * Waits until the syncer's first loads from disk are in the wiki, which can be after `open()`
 * returns. When they arrive, pages draw again and replace what a test has already found.
 * `$:/SiteTitle` is in every wiki folder, and `tiddlerExists` leaves out the shadow of it.
 */
export const waitForStartupSync = (iframeWin: Window) =>
  waitFor(() => {
    const { wiki } = (iframeWin as Window & { $tw: { wiki: { tiddlerExists(title: string): boolean } } }).$tw;
    expect(wiki.tiddlerExists("$:/SiteTitle")).toBe(true);
  });

/** Creates a note from the header's New… menu, as a user does. */
export const clickNewNote = async (
  iframeQueries: WikiOpenSession["iframeQueries"],
  user: Pick<WikiOpenSession["user"], "click">,
  kind = "Note",
): Promise<void> => {
  await user.click(await iframeQueries.findByRole("button", { name: "New…" }));
  await user.click(await iframeQueries.findByRole("menuitem", { name: kind }));
};

/** Finds a note in All and opens it. */
export const openFromAll = async (
  iframeQueries: WikiOpenSession["iframeQueries"],
  user: Pick<WikiOpenSession["user"], "click">,
  title: string,
): Promise<void> => {
  await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
  await user.click(await iframeQueries.findByText(title, { selector: ".tiddly-all-manager button" }));
  await waitFor(() => expect(iframeQueries.queryByLabelText("Filter notes by title")).toBeNull());
};

/** Unfolds or folds the preview of a note in All. */
export const togglePreview = async (
  iframeQueries: WikiOpenSession["iframeQueries"],
  user: Pick<WikiOpenSession["user"], "click">,
  title: string,
): Promise<void> => {
  const name = await iframeQueries.findByText(title, { selector: ".tiddly-all-manager button" });
  await user.click(within(name.parentElement!).getByRole("button", { name: /^(Show|Hide) preview$/ }));
};

export const openNote = (iframeWin: Window, title: string): void => {
  const { $tw } = iframeWin as unknown as {
    $tw: { wiki: { addTiddler(fields: Record<string, unknown>): void } };
  };
  $tw.wiki.addTiddler({ title: "$:/StoryList", list: [title] });
};

/** Titles of the notes and pages open in the story, top first. */
export const openTitles = (iframeDoc: Document): (string | null)[] =>
  Array.from(iframeDoc.querySelectorAll(".tc-tiddler-frame"), (frame) => frame.getAttribute("data-tiddler-title"));

export const typeInTiddlyEditor = async (wikiIframeBody: HTMLElement, text: string): Promise<void> => {
  const proseMirror = await waitFor(() => {
    const editor = wikiIframeBody.querySelector(".ProseMirror") as HTMLElement | null;
    expect(editor).toBeTruthy();
    return editor as HTMLElement;
  });
  const user = userEvent.setup();
  await user.click(proseMirror);
  await user.keyboard(text);
};

/**
 * A browser stops the scripts of a closed or reloaded page. jsdom does not: a sync that ends
 * later would read `document.body` of undefined and fail the run.
 */
const ignoreSyncsAfterClose = (iframeWin: Window): void => {
  const { syncer } = (iframeWin as Window & { $tw: { syncer: { updateDirtyStatus(): void } } }).$tw;
  const updateDirtyStatus = syncer.updateDirtyStatus.bind(syncer);
  syncer.updateDirtyStatus = () => {
    if (iframeWin.document) updateDirtyStatus();
  };
};

export class TestWiki {
  readonly rootPath: string;
  private wikiIframeTmpDir: string | null = null;

  constructor() {
    this.rootPath = createTempDir();
  }

  get tiddlersDir(): string {
    return join(this.rootPath, "tiddlers");
  }

  listTidBasenames(): string[] {
    return readdirSync(this.tiddlersDir).filter((name) => name.endsWith(".tid"));
  }

  /** Drops temp HTML used by {@link TestWiki.open} file-URL iframe load. */
  disposeWikiShellIframe(): void {
    if (this.wikiIframeTmpDir) {
      rmSync(this.wikiIframeTmpDir, { recursive: true, force: true });
      this.wikiIframeTmpDir = null;
    }
  }

  /**
   * `search` keeps a query string (e.g. `?disabledPlugins=...`) on the file-URL iframe load.
   * `bootPlugins` stands in for the shell's `__TIDDLY_BOOT_PLUGINS__`: jsdom does not expose
   * the test window as the file-URL iframe's parent.
   * `note` stands in for the shell's `__TIDDLY_NOTE__` in a note window, which has no sidebar.
   * `phone` and `tablet` make the wiki's media queries match as on that screen.
   */
  async open(page?: Parameters<TestWiki["load"]>[0]): Promise<WikiOpenSession> {
    await openDesktopPath(this.rootPath);

    await act(async () => {
      emitEvent("app-state-changed", getAppState());
    });
    return this.load(page);
  }

  /** The page as the app reloads it after a switch to another wiki. jsdom cannot reload a page. */
  reload(): Promise<WikiOpenSession> {
    this.disposeWikiShellIframe();
    return this.load();
  }

  private async load({
    search = "",
    bootPlugins,
    note,
    phone = false,
    tablet = false,
  }: {
    search?: string;
    bootPlugins?: Record<string, string>[];
    note?: string;
    phone?: boolean;
    tablet?: boolean;
  } = {}): Promise<WikiOpenSession> {
    const iframe = await waitFor(() => {
      const iframeCandidates = screen.getAllByLabelText("TiddlyWiki") as HTMLIFrameElement[];
      const candidate = iframeCandidates[iframeCandidates.length - 1];
      expect(candidate).toBeTruthy();
      return candidate;
    });
    const preload = `<script>${wikiIframeHeadPreload}${
      bootPlugins ? `\nwindow.__TIDDLY_BOOT_PLUGINS__ = ${JSON.stringify(bootPlugins).replace(/</g, "\\u003c")};` : ""
    }${note ? `\nwindow.parent.__TIDDLY_NOTE__ = ${JSON.stringify(note).replace(/</g, "\\u003c")};\nwindow.parent.__TIDDLY_NOTE_WINDOWS__ = true;` : ""}${phone || tablet ? `\n${narrowMatchMedia(SCREEN_QUERIES[phone ? "phone" : "tablet"])}` : ""}</script>`;
    const wikiPage = inject("wikiPage");
    if (!wikiPage) throw new Error("public/wiki/index.html is missing: run `npm run build:wiki`");
    const wikiHtml = wikiPage.replace(PRELOAD_SLOT, () => preload);
    const tmpDir = mkdtempSync(join(tmpdir(), "tiddly-iframe-html-"));
    this.wikiIframeTmpDir = tmpDir;
    const tmpHtmlPath = join(tmpDir, "index.html");
    writeFileSync(tmpHtmlPath, wikiHtml, "utf8");
    const tmpWikiHref = `${pathToFileURL(tmpHtmlPath).href}${search}`;

    await act(() => {
      iframe.removeAttribute("src");
      iframe.removeAttribute("srcdoc");
      iframe.src = tmpWikiHref;
    });
    await waitFor(() => {
      const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
      expect(doc?.body).toBeTruthy();
    });
    const iframeWin = iframe.contentWindow;
    expect(
      iframeWin && (iframeWin as Window & { __TW_WIKI_IFRAME_PRELOAD__?: boolean }).__TW_WIKI_IFRAME_PRELOAD__,
    ).toBe(true);

    const iframeBody = iframe.contentDocument?.body ?? iframeWin?.document?.body;
    if (!iframeBody) {
      throw new Error("iframe body missing");
    }
    const iframeQueries = within(iframeBody);
    if (phone || tablet) await iframeQueries.findByRole("button", { name: "Open sidebar" });
    else await iframeQueries.findAllByText(note ?? "Settings");

    if (!iframeWin) {
      throw new Error("iframe window missing");
    }
    ignoreSyncsAfterClose(iframeWin);
    // The parent window outlives the frame: a later wiki must not boot as a note window.
    if (note) delete (iframeWin.parent as Window).__TIDDLY_NOTE__;

    // The static sidebar (checked above) renders instantly from the bundled JS/HTML,
    // well before the syncer's initial getUpdatedTiddlers/loadTiddler sequence has
    // pulled disk-backed tiddlers (GettingStarted, user notes, etc.) into $tw.wiki.
    // Wait for that seed tiddler's real body so callers can rely on $tw.wiki content
    // -- not just chrome -- being present once open() resolves.
    await waitFor(() => {
      const tw = (
        iframeWin as Window & {
          $tw?: { wiki?: { getTiddler(title: string): { fields?: Record<string, unknown> } | undefined } };
        }
      ).$tw;
      const text = tw?.wiki?.getTiddler("GettingStarted")?.fields?.text;
      expect(typeof text === "string" && text.length > 0).toBe(true);
    });

    const iframeDoc = iframe.contentDocument;
    if (!iframeDoc) {
      throw new Error("iframe document missing");
    }

    const user = userEvent.setup({
      document: iframeDoc,
    });

    return {
      iframe,
      iframeBody,
      iframeQueries,
      iframeDoc,
      iframeWin,
      user,
    };
  }

  createTiddler(overrides: { title?: string; fields?: Partial<TwFields> } = {}) {
    const { title, ...fieldOverrides } = overrides;
    return twPutTiddler(title ?? randomString(), {
      text: randomString(),
      ...fieldOverrides,
    } as unknown as TwFields);
  }
}

export namespace Verifier {
  export const tiddlerContains = (path: string, text: string) => {
    const tiddler = readFileSync(path, "utf8");
    return tiddler.includes(text);
  };
}

/** For `wiki.open()`: opens the wiki with the Trash plugin off, so that notes have Delete. */
export const WITHOUT_TRASH = { search: `?disabledPlugins=${encodeURIComponent('["$:/plugins/tiddly-app-trash"]')}` };
