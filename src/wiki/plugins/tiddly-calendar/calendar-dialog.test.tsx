import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { type CalendarWikiAdapter, CalendarPage } from "./calendar";

const wiki: CalendarWikiAdapter = {
  listEventTitles: () => [],
  listTitles: () => [],
  getFields: () => undefined,
  tiddlerExists: () => false,
  saveTiddler: () => {},
  deleteTiddler: () => {},
  relinkTiddler: () => {},
  navigate: () => {},
  takeNewRequest: () => false,
  listViews: () => [],
  takeRequestedView: () => null,
  mountView: () => () => {},
  remindersEnabled: () => true,
  readReminders: () => ({ version: 1, items: {} }),
  writeReminders: () => {},
  deadlineWarnings: () => [],
};

const clickBeside = () => userEvent.click(screen.getByRole("dialog").previousElementSibling!);

const open = async (button: string) => {
  render(<CalendarPage wiki={wiki} />);
  await userEvent.click(screen.getByRole("button", { name: button }));
};

describe.each([
  ["New event", () => screen.getByLabelText("Title")],
  ["New reminder", () => screen.getByPlaceholderText("Remind me to…")],
])("%s dialog", (button, field) => {
  afterEach(cleanup);

  it("keeps what was typed on a click beside it", async () => {
    await open(button);
    await userEvent.type(field(), "Dentist");
    await clickBeside();
    expect(screen.queryByRole("dialog")).not.toBeNull();
    expect((field() as HTMLInputElement).value).toBe("Dentist");
  });

  it("closes on a click beside it when nothing changed", async () => {
    await open(button);
    await userEvent.type(field(), "a{Backspace}");
    await clickBeside();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["Cancel", "Escape"])("closes a changed dialog on %s", async (way) => {
    await open(button);
    await userEvent.type(field(), "Dentist");
    if (way === "Escape") await userEvent.keyboard("{Escape}");
    else await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("New reminder dialog", () => {
  afterEach(cleanup);

  it("stays open on a click beside it after only the weekdays changed", async () => {
    await open("New reminder");
    await userEvent.click(screen.getByRole("button", { name: "Days of week" }));
    await userEvent.click(screen.getByRole("button", { name: "Toggle day 0" }));
    await userEvent.click(screen.getByRole("button", { name: "Once" }));
    await clickBeside();
    expect(screen.queryByRole("dialog")).not.toBeNull();
  });
});
