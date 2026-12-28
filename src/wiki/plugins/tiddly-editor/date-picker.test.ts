import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { openDatePicker } from "./org-commands";

const done = vi.fn();
const at = { left: 20, top: 100, bottom: 120 };
const box = () => document.querySelector<HTMLElement>(".tiddly-org-date-picker");

beforeEach(() => {
  vi.stubGlobal("$tw", { wiki: { getTiddler: () => undefined } });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(40);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
  document.body.innerHTML = "<button>Another note</button>";
});
afterEach(() => {
  fireEvent.pointerDown(document.body);
  document.body.innerHTML = "";
  done.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shows which date it sets", () => {
  openDatePicker(at, "Pay rent", "deadline", done);
  expect(box()?.textContent).toContain("Deadline");
  openDatePicker(at, "Pay rent", "scheduled", done);
  expect(box()?.textContent).toContain("Scheduled");
});

it("closes on a press or a focus elsewhere, and leaves the focus there", () => {
  const other = screen.getByRole("button", { name: "Another note" });
  openDatePicker(at, "Pay rent", "deadline", done);
  fireEvent.pointerDown(screen.getByLabelText("Deadline date"));
  expect(box()).not.toBeNull();
  fireEvent.pointerDown(other);
  expect(box()).toBeNull();

  openDatePicker(at, "Pay rent", "deadline", done);
  screen.getByRole("button", { name: "Set" }).focus();
  expect(box()).not.toBeNull();
  other.focus();
  expect(box()).toBeNull();
  expect(document.activeElement).toBe(other);
  expect(done).not.toHaveBeenCalled();
});

it("opens inside the window", () => {
  openDatePicker(at, "Pay rent", "deadline", done);
  expect(box()!.style.top).toBe("126px");
  const { innerHeight, innerWidth } = window;
  openDatePicker(
    { left: innerWidth - 10, top: innerHeight - 30, bottom: innerHeight - 10 },
    "Pay rent",
    "deadline",
    done,
  );
  expect(box()!.style.top).toBe(`${innerHeight - 76}px`);
  expect(box()!.style.left).toBe(`${innerWidth - 308}px`);
});
