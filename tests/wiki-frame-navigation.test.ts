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

const cancels = (url: string, downloadRequest: string | null = null) => {
  const tid = read("src/wiki/template/tiddlers/$__plugins_tauri-shim_block-note-scripts.tid");
  let navigate: (event: object) => void = () => {};
  const window = {
    location: { href: WIKI },
    navigation: { addEventListener: (_type: string, listener: typeof navigate) => (navigate = listener) },
  };
  const module: { startup?: () => void } = {};
  new Function("exports", "window", "document", tid.slice(tid.indexOf("\n\n")))(module, window, document);
  module.startup!();
  const preventDefault = vi.fn();
  navigate({ destination: { url }, downloadRequest, preventDefault });
  return preventDefault.mock.calls.length > 0;
};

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

  it.each([
    "https://example.com/",
    "http://example.com/wiki/index.html",
    "about:blank",
    "data:text/html,x",
    "http://tauri.localhost/index.html",
    "unknown:x",
  ])("cancels a navigation to %s", (url) => expect(cancels(url)).toBe(true));

  it("leaves reloads, anchors and downloads alone", () => {
    expect(cancels(WIKI)).toBe(false);
    expect(cancels(`${WIKI}#Note`)).toBe(false);
    expect(cancels("blob:http://tauri.localhost/1", "notes.html")).toBe(false);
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
