import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { approvePlugin, openDesktopPath, pluginBootState, pluginReview, twPutTiddler } from "../src/lib/api";
import { TestWiki } from "./test-utils";

const PACK = "$:/plugins/user/probe";

const preloadScript = () => {
  const tid = readFileSync(
    join(process.cwd(), "src/wiki/template/tiddlers/$__plugins_tauri-shim_user-plugins-preload.tid"),
    "utf8",
  );
  return tid.slice(tid.indexOf("<script>") + "<script>".length, tid.indexOf("</script>"));
};

const runPreloadInFrame = (bootPlugins?: Record<string, string>[]) => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const frameWindow = frame.contentWindow as Window & { eval: (code: string) => unknown };
  Object.assign(frameWindow, { __TIDDLY_BOOT_PLUGINS__: bootPlugins });
  frameWindow.eval(preloadScript());
  return frameWindow;
};

const collectMessages = () => {
  const posted: unknown[] = [];
  const listener = (event: MessageEvent) => posted.push(event.data);
  window.addEventListener("message", listener);
  return { posted, stop: () => window.removeEventListener("message", listener) };
};

const iframeDisabledPlugins = () => {
  const src = screen.getByLabelText("TiddlyWiki").getAttribute("src") ?? "";
  return JSON.parse(new URL(src, "http://localhost").searchParams.get("disabledPlugins") ?? "[]") as string[];
};

/* When a preloaded plugin breaks boot, the shell reboots the wiki once with installed plugins off. */
describe("plugin safe mode", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("reports an error raised while preloaded plugins boot", async () => {
    const { posted, stop } = collectMessages();
    const frameWindow = runPreloadInFrame([{ title: PACK, text: "{}" }]);

    frameWindow.dispatchEvent(new ErrorEvent("error", { message: "boom" }));

    await waitFor(() => expect(posted).toEqual([{ type: "tiddly:boot-error", message: "boom" }]));
    stop();
  });

  it("does not report errors when no plugin was preloaded", async () => {
    const { posted, stop } = collectMessages();
    const frameWindow = runPreloadInFrame();

    frameWindow.dispatchEvent(new ErrorEvent("error", { message: "boom" }));

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posted).toEqual([]);
    stop();
  });

  it("reboots without installed plugins after a boot error in the wiki, and in no other window", async () => {
    const user = userEvent.setup();
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await twPutTiddler(PACK, {
      type: "application/json",
      "plugin-type": "plugin",
      name: "Probe",
      text: JSON.stringify({ tiddlers: {} }),
    });
    await approvePlugin(PACK, (await pluginReview(PACK)).hash);
    render(<App />);
    await wiki.open({ bootPlugins: (await pluginBootState()).approved });
    expect(iframeDisabledPlugins()).toEqual([]);

    const post = (source: Window | null, data: { type: string; message?: string }) =>
      act(async () => {
        window.dispatchEvent(new MessageEvent("message", { data, source }));
      });
    const wikiFrame = screen.getByLabelText<HTMLIFrameElement>("TiddlyWiki");
    const preview = document.body.appendChild(document.createElement("iframe"));
    await post(preview.contentWindow, { type: "tiddly:boot-error", message: "boom" });
    await post(preview.contentWindow, { type: "tiddly:open-settings" });
    preview.remove();
    expect(screen.queryByText(/safe mode/i)).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    expect(iframeDisabledPlugins()).toEqual([]);

    await post(wikiFrame.contentWindow, { type: "tiddly:boot-error", message: "boom" });
    expect(await screen.findByText(/safe mode/i)).toBeTruthy();
    await waitFor(() => expect(iframeDisabledPlugins()).toEqual([PACK]));
    expect(window.__TIDDLY_BOOT_PLUGINS__).toEqual([]);
    expect((await pluginBootState()).disabled).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Restart normally" }));
    await waitFor(() => expect(iframeDisabledPlugins()).toEqual([]));
    expect(screen.queryByText(/safe mode/i)).toBeNull();
  }, 30000);
});
