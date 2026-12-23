import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DETAILS_WIDTH_STORAGE_KEY, DetailsPanelFrame, widestPanel } from "./details-panel-frame";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const show = () => {
  render(
    <DetailsPanelFrame>
      <aside />
    </DetailsPanelFrame>,
  );
  const handle = screen.getByRole("separator", { name: "Resize details panel" });
  return { handle, width: () => Number(handle.getAttribute("aria-valuenow")) };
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
