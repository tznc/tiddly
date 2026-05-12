import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect } from "vitest";

import { openDesktopPath, twPutTiddler } from "../src/lib/api";
import type { TwFields } from "@/src/lib/types";
import { emitEvent } from "./setup";

const randomString = () => Math.random().toString(36).substring(2, 15);

const wikiIframeHeadPreload = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "wiki-iframe-preload.js"),
  "utf8"
);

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

/** Draft titles look like `Draft of 'New Tiddler 16' by local` (classic TW chrome). */
export const resolveDraftEditFrame = (
  wikiIframeBody: HTMLElement
): HTMLElement => {
  const frames = [
    ...wikiIframeBody.querySelectorAll(".tc-tiddler-edit-frame"),
  ] as HTMLElement[];
  const draft =
    frames.find((el) =>
      String(el.getAttribute("data-tiddler-title") ?? "").includes("Draft of")
    ) ?? frames[frames.length - 1];
  if (!draft) {
    throw new Error("no edit frame");
  }
  return draft;
};

/** Focuses the draft body textarea in the nested Codemirror iframe and types `text`. */
export const typeInDraftTiddlerEditor = async (
  wikiIframeBody: HTMLElement,
  text: string
): Promise<void> => {
  const draftEditorIframe = await waitFor(() => {
    const draft = resolveDraftEditFrame(wikiIframeBody);
    const frameEl = draft.querySelector(
      "iframe.tc-edit-texteditor"
    ) as HTMLIFrameElement | null;
    const ta = frameEl?.contentDocument?.querySelector("textarea");
    expect(frameEl && ta).toBeTruthy();
    return frameEl!;
  });

  await waitFor(() => {
    const doc =
      draftEditorIframe.contentDocument ??
      draftEditorIframe.contentWindow?.document;
    expect(doc?.body).toBeTruthy();
  });

  const editorBody =
    draftEditorIframe.contentDocument?.body ??
    draftEditorIframe.contentWindow?.document?.body;
  const editor = (await within(editorBody!).findByPlaceholderText(
    "Type the text for this tiddler"
  )) as HTMLTextAreaElement;
  const editorUser = userEvent.setup({
    document: draftEditorIframe.contentDocument!,
  });
  await editorUser.click(editor);
  await editorUser.keyboard(text);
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

  async open(): Promise<WikiOpenSession> {
    await openDesktopPath(this.rootPath);

    await act(async () => {
      emitEvent("app-state-changed", getAppState());
    });

    const iframeCandidates = screen.getAllByTitle(
      "TiddlyWiki"
    ) as HTMLIFrameElement[];
    const iframe = iframeCandidates[iframeCandidates.length - 1];
    if (!iframe) {
      throw new Error("TiddlyWiki iframe missing");
    }
    const wikiDir = join(process.cwd(), "public", "wiki");
    const wikiDirNormalized = wikiDir.endsWith(sep) ? wikiDir : `${wikiDir}${sep}`;
    const baseHref = pathToFileURL(wikiDirNormalized).href;
    let wikiHtml = readFileSync(join(wikiDir, "index.html"), "utf8");
    wikiHtml = wikiHtml.replace(
      "<head>",
      `<head><base href="${baseHref}"><script>${wikiIframeHeadPreload}</script>`
    );
    const tmpDir = mkdtempSync(join(tmpdir(), "tiddly-iframe-html-"));
    this.wikiIframeTmpDir = tmpDir;
    const tmpHtmlPath = join(tmpDir, "index.html");
    writeFileSync(tmpHtmlPath, wikiHtml, "utf8");
    const tmpWikiHref = pathToFileURL(tmpHtmlPath).href;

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
      iframeWin &&
        (iframeWin as Window & { __TW_WIKI_IFRAME_PRELOAD__?: boolean })
          .__TW_WIKI_IFRAME_PRELOAD__
    ).toBe(true);

    const iframeBody =
      iframe.contentDocument?.body ?? iframeWin?.document?.body;
    if (!iframeBody) {
      throw new Error("iframe body missing");
    }
    const iframeQueries = within(iframeBody);
    await iframeQueries.findByText("Home");
    await iframeQueries.findByText("Settings");

    if (!iframeWin) {
      throw new Error("iframe window missing");
    }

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

  createTiddler(
    overrides: { title?: string; fields?: Partial<TwFields> } = {}
  ) {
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