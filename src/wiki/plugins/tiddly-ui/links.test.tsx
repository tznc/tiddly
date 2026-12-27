import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as kit from "./kit";
import type { PluginProps } from "./widget";

class Base {
  parentDomNode: Element | null = null;
  domNodes: Node[] = [];
  attributes = {};
  computeAttributes() {}
  execute() {}
}

const DUNE = "https://books.invalid/dune";

const View = (_: PluginProps) => (
  <>
    <a href={DUNE} target="_blank" rel="noreferrer">
      <b>publisher</b>
    </a>
    <a href="//books.invalid/bare">bare</a>
    <a href={DUNE} onClick={(event) => event.stopPropagation()}>
      stops
    </a>
    <a href={DUNE} onClick={(event) => event.preventDefault()}>
      own
    </a>
    <a
      href={DUNE}
      onClick={(event) => {
        event.stopPropagation();
        event.preventDefault();
      }}
    >
      own, stopped
    </a>
    <a href="#Dune">note</a>
    <a href="mailto:ana@books.invalid">mail</a>
    <kit.Dialog open>
      <kit.DialogContent>
        <kit.DialogTitle>More</kit.DialogTitle>
        <a href={DUNE}>in a dialog</a>
      </kit.DialogContent>
    </kit.Dialog>
  </>
);

describe("a plugin's web links", () => {
  let posted: ReturnType<typeof vi.fn>;
  let widget: InstanceType<ReturnType<typeof kit.widget>>;

  beforeEach(() => {
    vi.useFakeTimers();
    posted = vi.fn();
    vi.spyOn(window, "postMessage").mockImplementation(posted as never);
    vi.stubGlobal("__TW_TAURI_BRIDGE__", {});
    widget = new (kit.widget(Base as never, View))();
    act(() => widget.render(document.body, null));
  });
  afterEach(() => {
    act(() => widget.onDestroy?.());
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const click = (text: string, type = "click", init: MouseEventInit = {}) => {
    const link = [...document.querySelectorAll("a")].find((a) => a.textContent === text);
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
    act(() => void (link?.firstElementChild ?? link)?.dispatchEvent(event));
    act(() => void vi.runAllTimers());
    return event.defaultPrevented;
  };
  const opened = () => posted.mock.calls.map(([message]) => message);
  const open = (url: string) => ({ type: "tiddly:open-link", url });

  it.each([
    ["a click", "publisher", "click", {}],
    ["a modified click", "publisher", "click", { ctrlKey: true }],
    ["a middle click", "publisher", "auxclick", { button: 1 }],
    ["a link in a dialog", "in a dialog", "click", {}],
    ["a link whose handler stops the click", "stops", "click", {}],
  ])("go to the system browser: %s", (_, text, type, init) => {
    expect(click(text, type, init)).toBe(true);
    expect(opened()).toEqual([open(DUNE)]);
  });

  it("include an address without a scheme", () => {
    click("bare");
    expect(opened()).toEqual([open("https://books.invalid/bare")]);
  });

  it("leave alone a right click, a link within the wiki, and other schemes", () => {
    expect(click("publisher", "auxclick", { button: 2 })).toBe(false);
    expect(click("note")).toBe(false);
    expect(click("mail")).toBe(false);
    expect(opened()).toEqual([]);
  });

  it("stay with a plugin that handles the click itself", () => {
    click("own");
    click("own, stopped");
    expect(opened()).toEqual([]);
  });

  it("are left to the browser outside Tiddly", () => {
    vi.stubGlobal("__TW_TAURI_BRIDGE__", undefined);
    expect(click("publisher")).toBe(false);
  });
});
