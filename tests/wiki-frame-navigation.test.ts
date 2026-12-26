// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { onWikiMessage } from "../src/wiki/plugins/lib/messages";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");

const WIKI = "http://tauri.localhost/wiki/index.html?disabledPlugins=%5B%5D";

const frameSources = () => {
  const html = new DOMParser().parseFromString(read("index.html"), "text/html");
  const policy = html.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ?? "";
  return /(?:^|;)\s*frame-src ([^;]+)/.exec(policy)?.[1]?.split(" ") ?? [];
};

type Navigation = { sameDocument?: boolean; navigationType?: string; downloadRequest?: string | null; info?: unknown };

const startWiki = () => {
  let navigate: (event: object) => void = () => {};
  const go = (
    url: string,
    { sameDocument = false, navigationType = "push", downloadRequest = null, info }: Navigation,
  ) => {
    const preventDefault = vi.fn();
    navigate({ destination: { url, sameDocument }, navigationType, downloadRequest, info, preventDefault });
    return preventDefault.mock.calls.length > 0;
  };
  const reloads: boolean[] = [];
  const window = {
    navigation: {
      addEventListener: (_type: string, listener: typeof navigate) => (navigate = listener),
      reload: ({ info }: { info?: unknown } = {}) => reloads.push(!go(WIKI, { navigationType: "reload", info })),
    },
  };
  const coreRefresh = vi.fn();
  const $tw = { rootWidget: { eventListeners: { "tm-browser-refresh": [coreRefresh] } } } as {
    reloadWiki?: () => void;
    rootWidget: { eventListeners: Record<string, (() => void)[]> };
  };
  for (const name of ["block-note-scripts", "app-reload"]) {
    const tid = read(`src/wiki/template/tiddlers/$__plugins_tauri-shim_${name}.tid`);
    const module: { startup?: () => void } = {};
    new Function("exports", "window", "document", "$tw", tid.slice(tid.indexOf("\n\n")))(module, window, document, $tw);
    module.startup!();
  }
  return { go, reloads, coreRefresh, $tw };
};

const cancels = (url: string, navigation: Navigation = {}) => startWiki().go(url, navigation);

/** HTML in a note must not put another page in the place of the wiki. */
describe("the wiki frame stays on the wiki", () => {
  it("lets the shell's frames load only the app's pages and links for other programs", () => {
    const [first, ...schemes] = frameSources();
    expect(first).toBe("'self'");
    for (const scheme of schemes) {
      expect(["mailto:", "tel:", "sms:", "tiddly:", "zotero:", "obsidian:"]).toContain(scheme);
      expect(cancels(`${scheme}x`)).toBe(false);
    }
  });

  it("lets tiddly.app's frames load the same links", () => {
    // Read as text: web/ has its own dependencies, which these tests do not install.
    const policy = /"frame-src ([^"]+)"/.exec(read("web/src/lib/app-shell.ts"))?.[1]?.split(" ");
    expect(policy).toEqual(frameSources());
  });

  it.each([
    "https://example.com/",
    "http://example.com/wiki/index.html",
    "about:blank",
    "data:text/html,x",
    "http://tauri.localhost/index.html",
    "unknown:x",
  ])("cancels a navigation to %s", (url) => expect(cancels(url)).toBe(true));

  it.each([WIKI, "http://tauri.localhost/wiki/index.html?preview=1", "http://tauri.localhost/wiki/index.html"])(
    "cancels a form, link or refresh that loads %s anew",
    (url) => expect(cancels(url, { navigationType: "replace" })).toBe(true),
  );

  it("leaves anchors, history changes and downloads alone", () => {
    expect(cancels(`${WIKI}#Note`, { sameDocument: true })).toBe(false);
    expect(cancels("blob:http://tauri.localhost/1", { downloadRequest: "notes.html" })).toBe(false);
  });

  it("cancels a reload that the app did not ask for, such as a meta refresh", () => {
    expect(cancels(WIKI, { navigationType: "reload" })).toBe(true);
  });

  it("lets the app and TiddlyWiki's refresh button reload, whatever a note holds", () => {
    document.body.innerHTML = '<meta http-equiv="refresh" content="99999">';
    const { $tw, reloads, coreRefresh } = startWiki();
    $tw.reloadWiki!();
    for (const listener of $tw.rootWidget.eventListeners["tm-browser-refresh"]) listener();
    expect(reloads).toEqual([true, true]);
    expect(coreRefresh).not.toHaveBeenCalled();
    document.body.innerHTML = "";
  });

  it("drops a message from a wiki frame that left the shell's origin", () => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-label", "TiddlyWiki");
    document.body.append(frame);
    const handler = vi.fn();
    const stop = onWikiMessage(handler);
    const send = (origin: string) =>
      window.dispatchEvent(
        new MessageEvent("message", { data: { type: "tiddly:open-settings" }, origin, source: frame.contentWindow }),
      );
    send("https://example.com");
    send("null");
    expect(handler).not.toHaveBeenCalled();
    send(window.location.origin);
    expect(handler).toHaveBeenCalledOnce();
    stop();
    frame.remove();
  });
});
