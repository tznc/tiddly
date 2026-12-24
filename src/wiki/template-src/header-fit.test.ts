import { afterEach, describe, expect, it, vi } from "vitest";

import { fitHeaderEnd } from "./header-fit";

const box = (className: string, natural: number, shown: number) => {
  const element = document.createElement("div");
  element.className = className;
  for (const [key, value] of Object.entries({ scrollWidth: natural, clientWidth: shown, offsetWidth: shown })) {
    Object.defineProperty(element, key, { value, configurable: true });
  }
  return element;
};

describe("fitHeaderEnd", () => {
  afterEach(() => vi.unstubAllGlobals());

  const setup = (plugins: HTMLElement) => {
    let resized = () => {};
    const frames: (() => void)[] = [];
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => delete frames[id - 1]);
    const header = document.createElement("header");
    const end = document.createElement("div");
    end.append(plugins, box("tb-seg", 100, 100));
    header.append(end);
    const stop = fitHeaderEnd(end);
    const nextFrame = () => frames.splice(0).forEach((frame) => frame?.());
    return { stop, resized, nextFrame, disconnect, content: () => header.style.getPropertyValue("--tb-end-content") };
  };

  it("changes the layout in the next frame, because TiddlyWiki shows an error for a resize loop", () => {
    const { resized, nextFrame, content } = setup(box("tb-anchor", 40, 40));
    resized();
    expect(content()).toBe("");
    nextFrame();
    expect(content()).toBe("160px");
  });

  it("counts the full width of plugin buttons that do not fit, and lets them scroll", () => {
    const plugins = box("tb-anchor", 300, 120);
    const { resized, nextFrame, content } = setup(plugins);
    resized();
    nextFrame();
    expect(content()).toBe("420px");
    expect(plugins.hasAttribute("data-crowded")).toBe(true);
  });

  it("does not scroll plugin buttons that fit", () => {
    const plugins = box("tb-anchor", 40, 40);
    const { resized, nextFrame } = setup(plugins);
    resized();
    nextFrame();
    expect(plugins.hasAttribute("data-crowded")).toBe(false);
  });

  it("does nothing after it stops", () => {
    const { stop, resized, nextFrame, disconnect, content } = setup(box("tb-anchor", 40, 40));
    resized();
    stop();
    nextFrame();
    expect(content()).toBe("");
    expect(disconnect).toHaveBeenCalled();
  });
});
