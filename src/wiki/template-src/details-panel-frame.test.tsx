import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DETAILS_WIDTH_STORAGE_KEY, DetailsPanelFrame, widestPanel } from "./details-panel-frame";

let setRoom: (panel: number) => void = () => {};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private resized: () => void) {}
      observe(row: Element) {
        if (row.tagName !== "SECTION") return;
        setRoom = (panel) => {
          Object.defineProperty(row, "clientWidth", { value: 400 + panel, configurable: true });
          act(() => this.resized());
        };
      }
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const show = (room = 600) => {
  render(
    <section>
      <main
        style={{ flexGrow: 1 }}
        ref={(main) => {
          if (main) Object.defineProperty(main, "offsetWidth", { value: 400 });
        }}
      />
      <div>
        <DetailsPanelFrame>
          <aside />
        </DetailsPanelFrame>
      </div>
    </section>,
  );
  setRoom(room);
  const handle = screen.queryByRole("separator", { name: "Resize details panel" }) as HTMLElement;
  return {
    handle,
    width: () => Number(screen.getByRole("separator").getAttribute("aria-valuenow")),
  };
};

const pointer = (type: "pointerDown" | "pointerMove" | "pointerUp", target: Element, clientX: number) => {
  const event = createEvent[type](target);
  Object.assign(event, { clientX, button: 0, pointerId: 1 });
  fireEvent(target, event);
};

it("widens as the handle is dragged left, stops at its limits, and saves when the drag ends", () => {
  const { handle, width } = show();
  expect(width()).toBe(304);
  pointer("pointerDown", handle, 1000);
  pointer("pointerMove", handle, 900);
  expect(width()).toBe(404);
  expect(localStorage.getItem(DETAILS_WIDTH_STORAGE_KEY)).toBeNull();
  pointer("pointerMove", handle, 100);
  expect(width()).toBe(560);
  pointer("pointerMove", handle, 1200);
  expect(width()).toBe(240);
  pointer("pointerMove", handle, 950);
  pointer("pointerUp", handle, 950);
  expect(localStorage.getItem(DETAILS_WIDTH_STORAGE_KEY)).toBe("354");
  pointer("pointerMove", handle, 700);
  expect(width()).toBe(354);
});

it("resizes with the arrow keys, resets on double-click, and starts at the saved width", async () => {
  localStorage.setItem(DETAILS_WIDTH_STORAGE_KEY, "400");
  const user = userEvent.setup();
  const { handle, width } = show();
  expect(width()).toBe(400);
  await user.tab();
  expect(document.activeElement).toBe(handle);
  await user.keyboard("{ArrowLeft}");
  expect(width()).toBe(416);
  await user.keyboard("{ArrowRight}{ArrowRight}");
  expect(width()).toBe(384);
  expect(localStorage.getItem(DETAILS_WIDTH_STORAGE_KEY)).toBe("384");
  await user.dblClick(handle);
  expect(width()).toBe(304);
  expect(localStorage.getItem(DETAILS_WIDTH_STORAGE_KEY)).toBeNull();
});

it("ignores a saved width that is not a number", () => {
  localStorage.setItem(DETAILS_WIDTH_STORAGE_KEY, "wide");
  expect(show().width()).toBe(304);
});

it("keeps the saved width when a narrow window holds the panel below it", async () => {
  localStorage.setItem(DETAILS_WIDTH_STORAGE_KEY, "500");
  const user = userEvent.setup();
  const { handle, width } = show(300);
  expect(width()).toBe(300);
  await user.tab();
  await user.keyboard("{ArrowLeft}");
  pointer("pointerDown", handle, 1000);
  pointer("pointerMove", handle, 900);
  pointer("pointerMove", handle, 1020);
  pointer("pointerMove", handle, 1000);
  pointer("pointerUp", handle, 1000);
  expect(localStorage.getItem(DETAILS_WIDTH_STORAGE_KEY)).toBe("500");
  setRoom(600);
  expect(width()).toBe(500);
  setRoom(300);
  await user.dblClick(handle);
  expect(localStorage.getItem(DETAILS_WIDTH_STORAGE_KEY)).toBeNull();
  setRoom(600);
  expect(width()).toBe(304);
});

it("draws no handle when there is no room to resize", () => {
  show(240);
  expect(screen.queryByRole("separator")).toBeNull();
  setRoom(300);
  expect(screen.queryByRole("separator")).not.toBeNull();
});

it("leaves the note, and a pane open beside it, 400px each", () => {
  const row = document.createElement("div");
  const add = (width: number, flexGrow: string) => {
    const child = row.appendChild(document.createElement("div"));
    child.style.flexGrow = flexGrow;
    Object.defineProperty(child, "offsetWidth", { value: width });
    return child;
  };
  Object.defineProperty(row, "clientWidth", { value: 1100, configurable: true });
  add(248, "0");
  add(548, "1");
  const panel = add(304, "0");
  expect(widestPanel(row, panel)).toBe(452);
  add(400, "1");
  expect(widestPanel(row, panel)).toBe(240);
  Object.defineProperty(row, "clientWidth", { value: 2000 });
  expect(widestPanel(row, panel)).toBe(560);
});

it("counts what is open inside the main area, unless it is stacked", () => {
  const row = document.body.appendChild(document.createElement("div"));
  row.innerHTML = `<div class="tiddly-main" style="flex-grow:1"><div style="flex-grow:1"></div><main></main></div><aside></aside>`;
  const [main, panel] = row.children as unknown as HTMLElement[];
  Object.defineProperty(row, "clientWidth", { value: 1100 });
  for (const [element, width] of [
    [main, 800],
    [main.children[0], 440],
    [main.children[1], 360],
  ] as const)
    Object.defineProperty(element, "offsetWidth", { value: width });
  expect(widestPanel(row, panel)).toBe(340);
  main.style.flexDirection = "column";
  expect(widestPanel(row, panel)).toBe(560);
  row.remove();
});
