import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listenForDrawerSwipe } from "./drawer-swipe";

const setOpen = vi.fn();
let stop: () => void;

const stubTouchActionMissingFromJsdom = () => {
  const computed = window.getComputedStyle;
  vi.spyOn(window, "getComputedStyle").mockImplementation((el) =>
    el.matches("[data-handle]") ? ({ overflowX: "visible", touchAction: "none" } as CSSStyleDeclaration) : computed(el),
  );
};

beforeEach(() => {
  document.body.innerHTML = `
    <main><p>note</p><input /><div contenteditable="true"><b>draft</b></div>
      <pre style="overflow-x: auto"><code>wide</code></pre><canvas></canvas>
      <div data-handle><i>handle</i></div></main>
    <div role="dialog"><span>sheet</span></div>
    <div role="dialog" data-sidebar="sidebar"><ul style="overflow-x: auto"><li>All</li></ul></div>`;
  for (const wide of document.querySelectorAll("pre, ul")) {
    Object.defineProperties(wide, { scrollWidth: { value: 900 }, clientWidth: { value: 300 } });
  }
  stubTouchActionMissingFromJsdom();
  stop = listenForDrawerSwipe(setOpen);
});
afterEach(() => {
  stop();
  setOpen.mockClear();
  vi.restoreAllMocks();
});

const touch = (type: string, target: Element, points: [number, number][], timeStamp: number) => {
  const event = new Event(type, { bubbles: true });
  const list = points.map(([clientX, clientY]) => ({ clientX, clientY }));
  Object.defineProperties(event, {
    touches: { value: type === "touchend" ? [] : list },
    changedTouches: { value: list },
    timeStamp: { value: timeStamp },
  });
  target.dispatchEvent(event);
};
const swipe = (selector: string, dx: number, dy = 0, ms = 200) => {
  const target = document.querySelector(selector)!;
  touch("touchstart", target, [[150, 300]], 1000);
  touch("touchend", target, [[150 + dx, 300 + dy]], 1000 + ms);
};

it("opens on a swipe to the right and closes on a swipe to the left, also inside the drawer", () => {
  swipe("p", 90, 10);
  expect(setOpen).toHaveBeenLastCalledWith(true);
  swipe("li", -90);
  expect(setOpen).toHaveBeenLastCalledWith(false);
});

it("leaves taps, scrolls, slow drags and pinches alone", () => {
  swipe("p", 20);
  swipe("p", 90, 80);
  swipe("p", 90, 0, 900);
  const note = document.querySelector("p")!;
  touch("touchstart", note, [[150, 300]], 1000);
  touch(
    "touchstart",
    note,
    [
      [150, 300],
      [200, 300],
    ],
    1050,
  );
  touch("touchend", note, [[260, 300]], 1200);
  expect(setOpen).not.toHaveBeenCalled();
});

it.each(["input", "b", "code", "canvas", "i"])("leaves a swipe on <%s>, which has its own use for it", (selector) => {
  swipe(selector, 90);
  expect(setOpen).not.toHaveBeenCalled();
});

it("does not open the sidebar over another sheet", () => {
  swipe("span", 90);
  expect(setOpen).not.toHaveBeenCalled();
});
