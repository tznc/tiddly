import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { approvePlugin, openDesktopPath, pluginBootState, pluginReview, twPutTiddler } from "../src/lib/api";
import * as api from "../src/lib/api";
import { FROZEN_AFTER_MS, SETTLE_MS } from "../src/lib/plugin-start";
import { TestWiki } from "./test-utils";

const PACK = "$:/plugins/user/probe";

const startupPack = (body: string, after = "startup") => ({
  title: PACK,
  type: "application/json",
  "plugin-type": "plugin",
  text: JSON.stringify({
    tiddlers: {
      [`${PACK}/start.js`]: {
        type: "application/javascript",
        "module-type": "startup",
        text: `exports.name = "probe"; exports.after = ["${after}"]; exports.startup = function () { ${body} };`,
      },
    },
  }),
});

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

/* When a plugin breaks boot, the shell turns that plugin off. When the wiki still does not start, all are off. */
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

    await waitFor(() =>
      expect(posted).toEqual([expect.objectContaining({ type: "tiddly:boot-error", message: "boom" })]),
    );
    stop();
  });

  it("does not take the browser's layout notice for a broken plugin, and still reports the next error", async () => {
    const { posted, stop } = collectMessages();
    const frameWindow = runPreloadInFrame([{ title: PACK, text: "{}" }]);
    const notice = "ResizeObserver loop completed with undelivered notifications.";

    for (const message of [notice, "boom"]) frameWindow.dispatchEvent(new ErrorEvent("error", { message }));

    await waitFor(() =>
      expect(posted).toEqual([expect.objectContaining({ type: "tiddly:boot-error", message: "boom" })]),
    );
    stop();
  });

  it.each([
    ["before the page is drawn", "startup"],
    ["after the page is drawn", "render"],
  ])("reports a plugin whose startup code throws %s", async (_when, after) => {
    const { posted, stop } = collectMessages();
    render(<App />);
    wiki = new TestWiki();
    const openedOrNeverDrawn = wiki.open({ bootPlugins: [startupPack(`throw new Error("boom");`, after)] });
    await openedOrNeverDrawn.catch(() => undefined);

    await waitFor(() =>
      expect(posted).toContainEqual({
        type: "tiddly:boot-error",
        message: expect.stringContaining("boom"),
        stack: expect.stringContaining(`${PACK}/start.js`),
      }),
    );
    stop();
  });

  it("does not report an error raised once the wiki has started", async () => {
    const { posted, stop } = collectMessages();
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin } = await wiki.open({ bootPlugins: [startupPack("")] });

    iframeWin.dispatchEvent(new ErrorEvent("error", { message: "boom" }));

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posted).not.toContainEqual(expect.objectContaining({ type: "tiddly:boot-error" }));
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

  const install = async (name: string) => {
    const title = `$:/plugins/user/${name}`;
    await twPutTiddler(title, {
      type: "application/json",
      "plugin-type": "plugin",
      name,
      text: JSON.stringify({ tiddlers: {} }),
    });
    await approvePlugin(title, (await pluginReview(title)).hash);
    return title;
  };
  const running = () => window.__TIDDLY_BOOT_PLUGINS__?.map(({ title }) => title);
  const startMark = () => Object.keys(localStorage).find((key) => key.startsWith("tiddly.plugins.starting:"));
  const startWell = async () => {
    const { iframeWin } = await (wiki as TestWiki).open({ bootPlugins: (await pluginBootState()).approved });
    vi.useFakeTimers();
    window.dispatchEvent(new MessageEvent("message", { data: { type: "tiddly:booted" }, source: iframeWin }));
    vi.advanceTimersByTime(SETTLE_MS);
    vi.useRealTimers();
    expect(startMark()).toBeUndefined();
  };
  const freeze = (key: string) => localStorage.setItem(key, String(Date.now() - FROZEN_AFTER_MS - 1));

  it("turns off the plugin that froze the last start, and all of them only when that does not help", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    const good = await install("good");
    const first = render(<App />);
    await screen.findByLabelText("TiddlyWiki");
    await waitFor(() => expect(startMark()).toBeTruthy());
    const key = startMark() as string;
    await startWell();
    first.unmount();

    const bad = await install("bad");
    localStorage.setItem(key, String(Date.now()));
    const other = render(<App />);
    await screen.findByLabelText("TiddlyWiki");
    expect(running()).toEqual([bad, good]);
    other.unmount();
    expect(startMark()).toBeUndefined();

    freeze(key);
    const repaired = render(<App />);
    expect(await screen.findByText(/bad stopped the wiki from starting, so it is off/)).toBeTruthy();
    await waitFor(() => expect(running()).toEqual([good]));
    expect((await pluginBootState()).disabled).toEqual([bad]);
    expect(screen.queryByText(/safe mode/i)).toBeNull();
    repaired.unmount();

    freeze(key);
    const safe = render(<App />);
    expect(await screen.findByText(/safe mode/i)).toBeTruthy();
    window.dispatchEvent(new Event("pagehide"));
    safe.unmount();

    render(<App />);
    expect(await screen.findByText(/safe mode/i)).toBeTruthy();
    await waitFor(() => expect(iframeDisabledPlugins()).toEqual(expect.arrayContaining([good, bad])));
    expect(running()).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Restart normally" }));
    await waitFor(() => expect(running()).toEqual([good]));
    expect(Number(localStorage.getItem(key))).toBeGreaterThan(Date.now() - FROZEN_AFTER_MS);
  }, 30000);

  it("loads the wiki again for an approved plugin, also when the answer comes at once", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    render(<App />);
    const before = await screen.findByLabelText("TiddlyWiki");
    await twPutTiddler(PACK, startupPack(""));
    const bootState = vi.spyOn(api, "pluginBootState").mockReturnValue({
      then: (done: (state: unknown) => void) => {
        done({ approved: [], pending: [], disabled: [] });
        return { catch: () => undefined };
      },
    } as never);
    const data = { type: "tiddly:review-plugin", title: PACK };
    const source = (before as HTMLIFrameElement).contentWindow;
    act(() => void window.dispatchEvent(new MessageEvent("message", { data, source })));
    const approve = await screen.findByRole<HTMLButtonElement>("button", { name: "Approve and reload" });
    await waitFor(() => expect(approve.disabled).toBe(false));
    await userEvent.click(approve);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Approve and reload" })).toBeNull());
    await waitFor(() => expect(screen.getByLabelText("TiddlyWiki")).not.toBe(before));
    bootState.mockRestore();
  });

  it("tells the app once the wiki has started with its plugins", async () => {
    const { posted, stop } = collectMessages();
    render(<App />);
    wiki = new TestWiki();
    await wiki.open({ bootPlugins: [startupPack("")] });
    await waitFor(() =>
      expect(posted.filter((data) => (data as { type: string }).type === "tiddly:booted")).toHaveLength(1),
    );
    stop();
  });

  it("turns off the plugin that an error names, and all of them when the next start fails too", async () => {
    const user = userEvent.setup();
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    const [good, bad] = [await install("good"), await install("bad")];
    render(<App />);
    const { iframeWin } = await wiki.open({ bootPlugins: (await pluginBootState()).approved });
    const breakBoot = (source: Window | null) =>
      act(async () => {
        const data = { type: "tiddly:boot-error", message: "boom", stack: `at eval (${bad}/start.js:1:1)` };
        window.dispatchEvent(new MessageEvent("message", { data, source }));
      });
    await breakBoot(document.body.appendChild(document.createElement("iframe")).contentWindow);
    expect(running()).toEqual([bad, good]);

    await breakBoot(iframeWin);
    expect(await screen.findByText(/bad stopped the wiki from starting, so it is off/)).toBeTruthy();
    await waitFor(() => expect(running()).toEqual([good]));
    expect(screen.queryByText(/safe mode/i)).toBeNull();

    await breakBoot((screen.getByLabelText("TiddlyWiki") as HTMLIFrameElement).contentWindow);
    expect(await screen.findByText(/safe mode/i)).toBeTruthy();
    await waitFor(() => expect(running()).toEqual([]));
    expect((await pluginBootState()).disabled).toEqual([bad]);

    await user.click(screen.getByRole("button", { name: "Open plugin settings" }));
    const settings = await screen.findByRole("dialog", { name: "Settings" });
    expect(await within(settings).findByRole("switch", { name: "good" })).toBeTruthy();
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: "Restart normally" }));
    await waitFor(() => expect(running()).toEqual([good]));
    expect(screen.queryByText(/safe mode/i)).toBeNull();
  }, 30000);
});
