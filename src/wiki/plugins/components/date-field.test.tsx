import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";

import { DateField } from "./date-field";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";

afterEach(cleanup);

function Form({ start, ...props }: { start: string; clearable?: boolean; min?: string }) {
  const [day, setDay] = useState(start);
  return (
    <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Edit</DialogTitle>
        <DateField label="Due date" onChange={setDay} value={day} {...props} />
        <output>{day}</output>
      </DialogContent>
    </Dialog>
  );
}
const field = () => screen.getByRole("button", { name: /^Due date/ });
const value = () => screen.getByRole("status").textContent;

it("says its date, sets another one and takes the focus back, inside a dialog", async () => {
  render(<Form start="2026-12-29" />);
  expect(field().textContent).toBe("Tue, Dec 29, 2026");
  await userEvent.click(field());
  expect(screen.getByRole("dialog", { name: "Due date" })).toBeTruthy();
  expect(screen.getByRole("gridcell", { selected: true }).contains(document.activeElement)).toBe(true);
  expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: /December 31, 2026/ }));
  expect(value()).toBe("2026-12-31");
  expect(screen.queryByRole("dialog", { name: "Due date" })).toBeNull();
  expect(document.activeElement).toBe(field());
});

it("closes only the calendar on Escape", async () => {
  render(<Form start="2026-12-29" />);
  await userEvent.click(field());
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Due date" })).toBeNull();
  expect(screen.getByRole("dialog", { name: "Edit" })).toBeTruthy();
  expect(value()).toBe("2026-12-29");
});

it("starts empty and clears where a date is optional", async () => {
  render(<Form clearable start="" />);
  expect(field().textContent).toBe("Pick a date");
  await userEvent.click(field());
  await userEvent.keyboard("{Enter}");
  expect(value()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await userEvent.click(field());
  await userEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(value()).toBe("");
});

it("offers no day before the first one allowed", async () => {
  render(<Form min="2026-12-15" start="2026-12-29" />);
  await userEvent.click(field());
  const day = (name: RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
  expect(day(/December 14, 2026/).disabled).toBe(true);
  expect(day(/December 15, 2026/).disabled).toBe(false);
});
