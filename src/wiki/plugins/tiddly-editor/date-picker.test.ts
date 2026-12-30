import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { openDatePicker } from "./org-commands";

const done = vi.fn();
const at = { left: 20, top: 100, bottom: 120 };
let fields: Record<string, unknown>;

const box = (name: string) => screen.queryByRole("dialog", { name });
const open = (field: "scheduled" | "deadline" = "deadline") =>
  act(async () => openDatePicker(at, "Pay rent", field, done));

beforeEach(() => {
  fields = { title: "Pay rent", deadline: "2026-12-29 09:00 +1w" };
  vi.stubGlobal("$tw", {
    Tiddler: class {
      fields: Record<string, unknown>;
      constructor(...parts: Record<string, unknown>[]) {
        this.fields = Object.assign({}, ...parts);
      }
    },
    wiki: {
      getTiddler: () => ({ fields }),
      getTiddlerText: () => "",
      addTiddler: (tiddler: { fields: Record<string, unknown> }) => {
        fields = tiddler.fields;
      },
    },
  });
  document.body.innerHTML = "<button>Another note</button>";
});
afterEach(async () => {
  await act(async () => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  });
  document.body.innerHTML = "";
  done.mockReset();
  vi.unstubAllGlobals();
});

it("shows which date it sets, one box at a time", async () => {
  await open("deadline");
  expect(box("Deadline date")?.textContent).toContain("Deadline");
  await open("scheduled");
  expect(box("Deadline date")).toBeNull();
  expect(box("Scheduled date")?.textContent).toContain("Scheduled");
});

it("starts on the note's date, and a chosen day keeps the time and the repeat", async () => {
  await open();
  const selected = screen.getByRole("gridcell", { selected: true });
  expect(selected.textContent).toBe("29");
  expect(selected.contains(document.activeElement)).toBe(true);
  await userEvent.click(screen.getByRole("button", { name: /December 31, 2026/ }));
  expect(fields.deadline).toBe("2026-12-31 09:00 +1w");
  expect(box("Deadline date")).toBeNull();
  expect(done).toHaveBeenCalledOnce();
});

it("sets a day of another month with the keyboard", async () => {
  await open();
  await userEvent.keyboard("{ArrowDown}{Enter}");
  expect(fields.deadline).toBe("2027-01-05 09:00 +1w");
});

it("clears the date", async () => {
  await open();
  await userEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(fields.deadline).toBeUndefined();
  expect(done).toHaveBeenCalledOnce();
});

it("changes nothing on Escape", async () => {
  await open();
  await userEvent.keyboard("{Escape}");
  expect(box("Deadline date")).toBeNull();
  expect(fields.deadline).toBe("2026-12-29 09:00 +1w");
  expect(done).toHaveBeenCalledOnce();
});

it("closes on a press or a focus elsewhere, and leaves the focus there", async () => {
  const other = screen.getByRole("button", { name: "Another note" });
  await open();
  await userEvent.click(other);
  await waitFor(() => expect(box("Deadline date")).toBeNull());

  await open();
  act(() => screen.getByRole("button", { name: "Clear" }).focus());
  expect(box("Deadline date")).not.toBeNull();
  act(() => other.focus());
  await waitFor(() => expect(box("Deadline date")).toBeNull());
  expect(document.activeElement).toBe(other);
  expect(done).not.toHaveBeenCalled();
});
