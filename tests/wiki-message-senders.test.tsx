import { act, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

type WikiWindow = Window & {
  MessageEvent: typeof MessageEvent;
  __TW_TAURI_BRIDGE__: Record<string, unknown>;
  $tw: {
    browserMessaging: { iframeInfoMap: Record<string, { domNode: HTMLIFrameElement }> };
    syncer: { syncFromServer: () => void };
    Tiddler: new (fields: Record<string, unknown>) => unknown;
    wiki: { addTiddler: (tiddler: unknown) => void; tiddlerExists: (title: string) => boolean };
  };
};

/* The wiki obeys messages from the shell, not from a page or a plugin preview that it shows. */
describe("messages into the wiki", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openWiki = async () => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    const win = session.iframeWin as WikiWindow;
    const frame = session.iframeDoc.body.appendChild(session.iframeDoc.createElement("iframe"));
    const send = (source: Window | null, data: unknown) =>
      act(async () => {
        win.dispatchEvent(new win.MessageEvent("message", { data, source }));
      });
    return { ...session, win, frame, send };
  };

  it("takes shell messages only from the shell", async () => {
    const { win, frame, send, iframeQueries } = await openWiki();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const syncFromServer = vi.spyOn(win.$tw.syncer, "syncFromServer").mockImplementation(() => {});
    const citeReferences = vi.fn(async () => ({ items: [] }));
    Object.assign(win.__TW_TAURI_BRIDGE__, { cite_references: citeReferences });
    win.$tw.wiki.addTiddler(
      new win.$tw.Tiddler({ title: "@doe2020", tags: "$:/tags/Reference", "cite-key": "doe2020" }),
    );
    const opened: unknown[] = [];
    win.addEventListener("tiddly-shell:navigate-open-solo", (event) => opened.push((event as CustomEvent).detail));

    const messages = [
      { type: "tiddly:window-focused" },
      { type: "tiddly:tiddlers-imported" },
      { type: "tiddly:navigate-open-solo", title: "$:/ControlPanel" },
      { type: "tiddly:open-export-modal" },
      { type: "tiddly:export-complete-toast", message: "Your disk is full", outputDir: "/" },
    ];
    for (const source of [frame.contentWindow, null]) {
      for (const message of messages) await send(source, message);
    }
    expect(syncFromServer).not.toHaveBeenCalled();
    expect(citeReferences).not.toHaveBeenCalled();
    expect(opened).toEqual([]);
    expect(iframeQueries.queryByText("Export Wiki")).toBeNull();
    expect(iframeQueries.queryByText("Your disk is full")).toBeNull();

    for (const message of messages) await send(win.parent, message);
    expect(syncFromServer).toHaveBeenCalledTimes(2);
    expect(citeReferences).toHaveBeenCalledOnce();
    expect(opened).toEqual([{ title: "$:/ControlPanel" }]);
    expect(await iframeQueries.findByText("Export Wiki")).toBeTruthy();
    expect(await iframeQueries.findByText("Your disk is full")).toBeTruthy();
  }, 60000);

  it("saves tiddlers only from a plugin library that the user opened", async () => {
    const { win, frame, send } = await openWiki();
    const tiddler = (title: string) => ({
      verb: "GET-RESPONSE",
      status: "200",
      cookies: { type: "save-tiddler" },
      body: JSON.stringify({ title, text: "x" }),
    });

    await send(frame.contentWindow, tiddler("Planted"));
    await send(null, tiddler("Planted"));
    expect(win.$tw.wiki.tiddlerExists("Planted")).toBe(false);
    await send(frame.contentWindow, null);
    expect(win.document.querySelector(".tc-error-form")).toBeNull();

    win.$tw.browserMessaging.iframeInfoMap["https://library.test/"] = { domNode: frame };
    await send(frame.contentWindow, tiddler("From library"));
    await waitFor(() => expect(win.$tw.wiki.tiddlerExists("From library")).toBe(true));
  }, 60000);
});
