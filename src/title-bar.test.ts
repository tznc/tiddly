import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  windowIsFullscreen: vi.fn(async () => false),
  windowStartDragging: vi.fn(async () => {}),
  titleBarDoubleClick: vi.fn(async () => {}),
  uiZoom: vi.fn(async (): Promise<number | null> => 100),
}));
const events = vi.hoisted(() => ({ resize: () => {}, zoom: (_event: { payload: number }) => {} }));
vi.mock("./lib/api", () => api);
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: () => void) => {
    events[name === "ui-zoom-changed" ? "zoom" : "resize"] = handler;
    return () => {};
  }),
}));

import { installTitleBar } from "./title-bar";

const press = (target: Element, init: MouseEventInit = {}) => {
  const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientY: 20, detail: 1, ...init });
  target.dispatchEvent(event);
  return event;
};
const doubleClick = (target: Element, upX = 0) => {
  press(target);
  press(target, { detail: 2 });
  target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: upX, clientY: 20, detail: 2 }));
};
const root = document.documentElement;
const find = (selector: string) => document.querySelector(selector)!;

describe("without the macOS overlay title bar", () => {
  it("adds no gap, no listeners and no hook for the wiki", () => {
    installTitleBar();
    press(document.body);
    doubleClick(document.body);
    expect(root.classList.contains("overlay-title-bar")).toBe(false);
    expect(window.__TIDDLY_ATTACH_TITLE_BAR__).toBeUndefined();
    expect(api.windowIsFullscreen).not.toHaveBeenCalled();
    expect(api.windowStartDragging).not.toHaveBeenCalled();
    expect(api.titleBarDoubleClick).not.toHaveBeenCalled();
  });
});

describe("with the macOS overlay title bar", () => {
  let uninstall: () => void;
  beforeEach(() => {
    vi.clearAllMocks();
    api.windowIsFullscreen.mockResolvedValue(false);
    window.__TIDDLY_OVERLAY_TITLE_BAR__ = true;
    document.body.innerHTML = `
      <header><div id="empty"></div><strong>Note</strong>
        <button><svg></svg></button><input /><canvas></canvas>
        <div role="menu"><div id="in-menu"></div></div>
      </header>`;
    uninstall = installTitleBar();
  });
  afterEach(() => {
    uninstall();
    delete window.__TIDDLY_OVERLAY_TITLE_BAR__;
  });

  it("drags from empty parts of the top bar, without selecting text", () => {
    expect(press(find("#empty")).defaultPrevented).toBe(true);
    expect(press(find("header")).defaultPrevented).toBe(true);
    expect(api.windowStartDragging).toHaveBeenCalledTimes(2);
  });

  it.each(["button", "svg", "input", "strong", "canvas", "#in-menu"])("never drags from %s", (selector) => {
    expect(press(find(selector)).defaultPrevented).toBe(false);
    doubleClick(find(selector));
    expect(api.windowStartDragging).not.toHaveBeenCalled();
    expect(api.titleBarDoubleClick).not.toHaveBeenCalled();
  });

  it("ignores presses below the bar, right clicks and Control clicks", () => {
    press(find("#empty"), { clientY: 40 });
    press(find("#empty"), { button: 2 });
    press(find("#empty"), { ctrlKey: true });
    expect(api.windowStartDragging).not.toHaveBeenCalled();
  });

  it("runs the double-click action on release, unless the pointer moved", () => {
    doubleClick(find("#empty"), 30);
    expect(api.titleBarDoubleClick).not.toHaveBeenCalled();
    doubleClick(find("#empty"));
    expect(api.titleBarDoubleClick).toHaveBeenCalledTimes(1);
  });

  it("drops the gap and dragging in full screen, and restores both after", async () => {
    expect(root.classList.contains("overlay-title-bar")).toBe(true);
    api.windowIsFullscreen.mockResolvedValue(true);
    events.resize();
    await vi.waitFor(() => expect(root.classList.contains("overlay-title-bar")).toBe(false));
    press(find("#empty"));
    expect(api.windowStartDragging).not.toHaveBeenCalled();
    api.windowIsFullscreen.mockResolvedValue(false);
    events.resize();
    await vi.waitFor(() => expect(root.classList.contains("overlay-title-bar")).toBe(true));
  });

  it("keeps the bar and the gap at the size of the window buttons, which do not zoom", async () => {
    const sizes = ({ style }: HTMLElement) => [
      style.getPropertyValue("--title-bar-height"),
      style.getPropertyValue("--window-buttons-width"),
    ];
    const inner = document.body.appendChild(document.createElement("iframe")).contentWindow!;
    window.__TIDDLY_ATTACH_TITLE_BAR__!(inner);
    expect(sizes(root)).toEqual(["40px", "80px"]);

    events.zoom({ payload: 50 });
    expect(sizes(root)).toEqual(["80px", "160px"]);
    expect(sizes(inner.document.documentElement)).toEqual(["80px", "160px"]);
    press(find("#empty"), { clientY: 79 });
    expect(api.windowStartDragging).toHaveBeenCalledTimes(1);

    events.zoom({ payload: 200 });
    expect(sizes(root)).toEqual(["40px", "40px"]);
    press(find("#empty"), { clientY: 41 });
    expect(api.windowStartDragging).toHaveBeenCalledTimes(1);
  });

  it("starts at the saved zoom, and at 100% when the app has no zoom", async () => {
    uninstall();
    api.uiZoom.mockResolvedValueOnce(50);
    uninstall = installTitleBar();
    await vi.waitFor(() => expect(root.style.getPropertyValue("--title-bar-height")).toBe("80px"));
    uninstall();
    api.uiZoom.mockRejectedValueOnce("Command ui_zoom not found");
    uninstall = installTitleBar();
    await Promise.resolve();
    expect(root.style.getPropertyValue("--title-bar-height")).toBe("40px");
  });

  it("gives the shell the wiki frame before TiddlyWiki boots, and tolerates a foreign parent", () => {
    const tid = readFileSync("src/wiki/template/tiddlers/$__plugins_tauri-shim_title-bar-preload.tid", "utf8");
    const preload = new Function("window", tid.slice(tid.indexOf("<script>") + 8, tid.indexOf("</script>")));
    const attach = vi.fn();
    const frame = { parent: { __TIDDLY_ATTACH_TITLE_BAR__: attach } };
    preload(frame);
    expect(attach).toHaveBeenCalledWith(frame);
    const foreign = {
      get parent(): never {
        throw new Error("cross-origin");
      },
    };
    expect(() => preload(foreign)).not.toThrow();
  });

  it("covers the wiki frame, whose gap goes when a banner sits above it", () => {
    const frame = document.body.appendChild(document.createElement("iframe"));
    const inner = frame.contentWindow!;
    window.__TIDDLY_ATTACH_TITLE_BAR__!(inner);
    expect(inner.document.documentElement.classList.contains("overlay-title-bar")).toBe(true);
    press(inner.document.body);
    expect(api.windowStartDragging).toHaveBeenCalledTimes(1);

    frame.getBoundingClientRect = () => ({ top: 45 }) as DOMRect;
    window.__TIDDLY_ATTACH_TITLE_BAR__!(inner);
    expect(inner.document.documentElement.classList.contains("overlay-title-bar")).toBe(false);
  });
});
