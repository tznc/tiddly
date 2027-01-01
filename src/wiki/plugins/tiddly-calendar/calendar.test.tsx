import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CalendarPage, type CalendarWikiAdapter } from "./calendar";

const wiki = {
  listEventTitles: () => ["Standup"],
  getFields: () => ({
    "calendar-start": "2026-08-14T10:00:00",
    "calendar-end": "2026-08-14T10:15:00",
  }),
  takeNewRequest: () => false,
  takeRequestedView: () => null,
  listViews: () => [],
  remindersEnabled: () => false,
  readReminders: () => ({ version: 1, items: {} }),
} as unknown as CalendarWikiAdapter;

const bridge = {
  calendar_open_url: vi.fn(async (_url: string) => {}),
  calendar_export_ics_file: vi.fn(async (_fileName: string, _contents: string) => "/tmp/Standup.ics"),
};

beforeEach(() => {
  vi.stubGlobal("__TW_TAURI_BRIDGE__", bridge);
  render(<CalendarPage wiki={wiki} />);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const choose = async (name: string) => {
  await userEvent.click(screen.getByRole("button", { name: "Actions for Standup" }));
  await userEvent.click(screen.getByRole("menuitem", { name }));
};

it("sends an event to Google Calendar from its menu", async () => {
  expect(screen.queryByRole("button", { name: "Google Calendar" })).toBeNull();
  await choose("Add to Google Calendar");
  expect(bridge.calendar_open_url).toHaveBeenCalledWith(expect.stringContaining("calendar.google.com"));
});

it("opens an event in the calendar app from its menu", async () => {
  expect(screen.queryByRole("button", { name: "Export .ics" })).toBeNull();
  await choose("Open in calendar app");
  expect(bridge.calendar_export_ics_file).toHaveBeenCalledWith(
    expect.stringMatching(/\.ics$/),
    expect.stringContaining("SUMMARY:Standup"),
  );
});

it("shows on the card why the calendar app did not open", async () => {
  bridge.calendar_export_ics_file.mockRejectedValueOnce("no app for .ics");
  await choose("Open in calendar app");
  expect(await screen.findByText("Couldn't open the calendar app: no app for .ics")).toBeTruthy();
});
