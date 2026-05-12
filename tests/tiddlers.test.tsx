import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

import { configure, getConfig } from "@testing-library/dom";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, Mock } from "vitest";

import { twDeleteTiddler, twGetTiddler, twPutTiddler } from "../src/lib/api";
import App from "../src/App";
import { getAppState, TestWiki } from "./test-utils";
import { emitEvent } from "./setup";
import { listen } from "@tauri-apps/api/event";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const wikiIframeHeadPreload = fs.readFileSync(
  path.join(testDir, "wiki-iframe-preload.js"),
  "utf8",
);

describe("crud", () => {
  let prevGetElementError: ReturnType<typeof getConfig>["getElementError"];
  let prevAsyncUtilTimeout: number;

  beforeEach(() => {
    const cfg = getConfig();
    prevGetElementError = cfg.getElementError;
    prevAsyncUtilTimeout = cfg.asyncUtilTimeout;
    // TW + shell boot in JSDOM often exceeds 1000ms; iframe DOM diagnostics can trip
    // Chai/loupe on cross-realm nodes unless getElementError skips pretty-printing.
    configure({
      asyncUtilTimeout: 15_000,
      getElementError(message) {
        const err = new Error(message ?? "Testing library error");
        err.name = "TestingLibraryElementError";
        return err;
      },
    });
  });

  afterEach(() => {
    configure({
      getElementError: prevGetElementError,
      asyncUtilTimeout: prevAsyncUtilTimeout,
    });
  });

  it(
    "creates, reads, updates, and deletes tiddlers via the host store",
    async () => {
      render(<App />);
      await screen.findByText("Recent wikis");
      await waitFor(() => {
        expect((listen as Mock<typeof listen>).mock.calls.length).toBeGreaterThan(
          0,
        );
      });
      const wiki = new TestWiki();
      await wiki.open();
      await act(async () => {
        emitEvent("app-state-changed", getAppState());
      });

      const title = "Vitest host crud tiddler";
      await twPutTiddler(title, {
        type: "text/vnd.tiddlywiki",
        text: "original",
        tags: "",
      });
      let fields = await twGetTiddler(title);
      expect(fields.text).toMatch(/original/);

      await twPutTiddler(title, { ...fields, text: "revised" });
      fields = await twGetTiddler(title);
      expect(fields.text).toMatch(/revised/);

      await twDeleteTiddler(title);
      await expect(twGetTiddler(title)).rejects.toThrow(/Tiddler not found/);
    },
    30_000,
  );

  it(
    "loads the wiki iframe from a file URL (shell smoke)",
    async () => {
      render(<App />);
      await screen.findByText("Recent wikis");
      await waitFor(() => {
        expect((listen as Mock<typeof listen>).mock.calls.length).toBeGreaterThan(
          0,
        );
      });
      const wiki = new TestWiki();
      await wiki.open();
      await act(async () => {
        emitEvent("app-state-changed", getAppState());
      });

      const iframeCandidates = screen.getAllByTitle(
        "TiddlyWiki",
      ) as HTMLIFrameElement[];
      const iframe = iframeCandidates[iframeCandidates.length - 1];
      if (!iframe) {
        throw new Error("TiddlyWiki iframe missing");
      }
      const wikiDir = path.join(process.cwd(), "public", "wiki");
      const baseHref = pathToFileURL(
        wikiDir.endsWith(path.sep) ? wikiDir : `${wikiDir}${path.sep}`,
      ).href;
      let wikiHtml = fs.readFileSync(path.join(wikiDir, "index.html"), "utf8");
      wikiHtml = wikiHtml.replace(
        "<head>",
`<head><base href="${baseHref}"><script>${wikiIframeHeadPreload}</script>`,
      );
      const tmpDir = fs.mkdtempSync(path.join(tmpdir(), "tiddly-iframe-html-"));
      const tmpHtmlPath = path.join(tmpDir, "index.html");
      fs.writeFileSync(tmpHtmlPath, wikiHtml, "utf8");
      const tmpWikiHref = pathToFileURL(tmpHtmlPath).href;
      try {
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
              .__TW_WIKI_IFRAME_PRELOAD__,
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

        const viewBody = "VIEW_MODE_SMOKE_BODY_UNIQUE";

        const tiddlersDir = path.join(wiki.rootPath, "tiddlers");
        const listTidBasenames = () =>
          fs
            .readdirSync(tiddlersDir)
            .filter((name) => name.endsWith(".tid"));
        const tidCountBefore = listTidBasenames().length;

        await user.click(iframeQueries.getByRole("button", { name: "New note" }));

        /** Draft titles look like `Draft of 'New Tiddler 16' by local` (classic TW chrome). */
        const resolveDraftEditFrame = (): HTMLElement => {
          const frames = [
            ...iframeBody.querySelectorAll(".tc-tiddler-edit-frame"),
          ] as HTMLElement[];
          const draft =
            frames.find((el) =>
              String(el.getAttribute("data-tiddler-title") ?? "").includes(
                "Draft of",
              ),
            ) ?? frames[frames.length - 1];
          if (!draft) {
            throw new Error("no edit frame");
          }
          return draft;
        };

        const draftEditorIframe = await waitFor(() => {
          const draft = resolveDraftEditFrame();
          const frameEl = draft.querySelector(
            "iframe.tc-edit-texteditor",
          ) as HTMLIFrameElement | null;
          const ta = frameEl?.contentDocument?.querySelector("textarea");
          expect(frameEl && ta).toBeTruthy();
          return frameEl!;
        });

        const nestedDoc = draftEditorIframe.contentDocument!;
        const textarea = nestedDoc.querySelector("textarea");
        if (!textarea) {
          throw new Error("draft editor textarea missing");
        }
        const userNested = userEvent.setup({ document: nestedDoc });
        await userNested.click(textarea);
        await userNested.keyboard(viewBody);

        const draftTitle = resolveDraftEditFrame().getAttribute(
          "data-tiddler-title",
        );
        expect(draftTitle).toBeTruthy();

        await waitFor(
          () => {
            const tw = (
              iframeWin as Window & {
                $tw?: {
                  wiki: {
                    getTiddler(title: string): { fields: unknown } | undefined;
                  };
                };
              }
            ).$tw;
            const raw = String(
              (
                tw?.wiki?.getTiddler(draftTitle!)?.fields as
                  | Record<string, unknown>
                  | undefined
              )?.text ?? "",
            );
            expect(raw).toContain(viewBody);
          },
          { timeout: 15_000 },
        );

        const draftForSave = resolveDraftEditFrame();
        await user.click(
          within(draftForSave).getByRole("button", {
            name: "Confirm changes to this tiddler",
          }),
        );

        const marker = await waitFor(() =>
          within(iframeBody).getByText(viewBody),
        );
        const frame = marker.closest(".tc-tiddler-frame");
        expect(frame?.classList.contains("tc-tiddler-view-frame")).toBe(true);
        expect(frame?.classList.contains("tc-tiddler-edit-frame")).toBe(false);

        await waitFor(
          () => {
            expect(listTidBasenames().length).toBe(tidCountBefore + 1);
            const onDisk = listTidBasenames().some((basename) =>
              fs
                .readFileSync(path.join(tiddlersDir, basename), "utf8")
                .includes(viewBody),
            );
            expect(onDisk).toBe(true);
          },
          { timeout: 15_000 },
        );
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
