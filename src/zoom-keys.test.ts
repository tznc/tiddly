import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const script = readFileSync("src-tauri/src/zoom_keys.js", "utf8");

type Win = Window & typeof globalThis & { __TAURI_INTERNALS__?: { invoke: unknown } };

const page = (platform: string) => {
  const iframe = document.body.appendChild(document.createElement("iframe"));
  const frame = iframe.contentWindow as Win;
  const invoke = vi.fn(async () => {});
  (frame.top as Win).__TAURI_INTERNALS__ = { invoke };
  Object.defineProperty(frame.navigator, "platform", { value: platform });
  frame.eval(script);
  const press = (init: KeyboardEventInit) => {
    const seen = vi.fn();
    frame.document.addEventListener("keydown", seen, { once: true });
    const event = new frame.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    frame.document.body.dispatchEvent(event);
    return { taken: event.defaultPrevented, reachedPage: seen.mock.calls.length > 0 };
  };
  return { frame, invoke, press };
};

describe("zoom keys pressed in the wiki iframe", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it.each([
    [{ key: "=" }, true],
    [{ key: "+", shiftKey: true }, true],
    [{ key: "+", code: "NumpadAdd" }, true],
    [{ key: "-" }, false],
    [{ key: "-", code: "NumpadSubtract" }, false],
  ])("one press of Cmd and %o is one step", (init, zoomIn) => {
    const { invoke, press } = page("MacIntel");
    expect(press({ metaKey: true, ...init })).toEqual({ taken: true, reachedPage: false });
    expect(invoke.mock.calls).toEqual([["step_ui_zoom", { zoomIn }]]);
  });

  it("leaves the key to the menu when the frame cannot reach the shell", () => {
    const { frame, press } = page("MacIntel");
    delete (frame.top as Win).__TAURI_INTERNALS__;
    expect(press({ metaKey: true, key: "=" })).toEqual({ taken: false, reachedPage: true });
  });

  it("uses Ctrl elsewhere and leaves other keys to the page", () => {
    const { invoke, press } = page("Linux x86_64");
    expect(press({ ctrlKey: true, key: "-" }).taken).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(1);
    for (const init of [
      { key: "-" },
      { key: "+", shiftKey: true },
      { metaKey: true, key: "=" },
      { ctrlKey: true, key: "0" },
      { ctrlKey: true, altKey: true, key: "+" },
    ]) {
      expect(press(init)).toEqual({ taken: false, reachedPage: true });
    }
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
