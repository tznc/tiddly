import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { pluginBootState } from "../src/lib/api";
import { runPluginTool, toolWiki } from "../src/wiki/template-src/plugin-tools";
import { emitEvent, resetTauriMocks, setCommandHandler } from "./setup";
import { TestWiki } from "./test-utils";

/* The shell relays the app's plugin tool calls into the wiki iframe and its answers back. */
describe("plugin tool relay", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    resetTauriMocks();
    cleanup();
  });

  it("posts a tool request into the iframe with the pending packs", async () => {
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    const frameWindow = (screen.getAllByTitle("TiddlyWiki").at(-1) as HTMLIFrameElement).contentWindow as Window;
    const post = vi.spyOn(frameWindow, "postMessage");

    await act(async () => {
      emitEvent("plugin-tool-request", { id: 3, name: "plugin_list", arguments: { query: "inbox" } });
    });

    expect(post).toHaveBeenCalledWith(
      { type: "tiddly:plugin-tool", id: 3, name: "plugin_list", arguments: { query: "inbox" }, context: { pending: [] } },
      "*",
    );
  }, 30000);

  it("sends the iframe's answer to the app, and ignores answers from other windows", async () => {
    const replies: unknown[] = [];
    setCommandHandler("plugin_tool_reply", (args) => {
      replies.push(args);
    });
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    const frameWindow = (screen.getAllByTitle("TiddlyWiki").at(-1) as HTMLIFrameElement).contentWindow as Window;

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", { data: { type: "tiddly:plugin-tool-result", id: 4, error: "x" }, source: window }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "tiddly:plugin-tool-result", id: 3, result: [{ title: "$:/plugins/tiddly-inbox" }] },
          source: frameWindow,
        }),
      );
    });

    await waitFor(() =>
      expect(replies).toEqual([{ id: 3, result: [{ title: "$:/plugins/tiddly-inbox" }], error: null }]),
    );
  }, 30000);

  it("answers from the booted wiki, built-in plugins included", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin } = await wiki.open();
    const tw = toolWiki((iframeWin as unknown as { $tw: Parameters<typeof toolWiki>[0] }).$tw);

    const inbox = ((await runPluginTool(tw, { pending: [] }, "plugin_list", { query: "inbox" })) as unknown as { title: string; hasJavaScript: boolean }[])
      .find((plugin) => plugin.title === "$:/plugins/tiddly-inbox");
    expect(inbox?.hasJavaScript).toBe(true);
    const read = (await runPluginTool(tw, { pending: [] }, "plugin_read", { plugin: "$:/plugins/tiddly-inbox" })) as unknown as {
      tiddlers: { title: string }[];
    };
    expect(read.tiddlers.length).toBeGreaterThan(0);
    expect(tw.widgetNames()).toEqual(expect.arrayContaining(["list", "transclude", "tiddly-sidebar"]));
  }, 30000);

  it("writes a pack through the bridge so it lands on disk pending review", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin } = await wiki.open();
    const frame = iframeWin as unknown as {
      $tw: Parameters<typeof toolWiki>[0];
      __TW_TAURI_BRIDGE__: { tw_put_tiddler: Parameters<typeof toolWiki>[1] };
    };
    const tw = toolWiki(frame.$tw, frame.__TW_TAURI_BRIDGE__.tw_put_tiddler);

    await runPluginTool(tw, { pending: [] }, "plugin_write", { slug: "today", tiddlers: { tab: { text: "hi" } } });

    expect((await pluginBootState()).pending).toEqual(["$:/plugins/user/today"]);
  }, 30000);
});
