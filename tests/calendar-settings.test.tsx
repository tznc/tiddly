import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CalendarSyncStatus, LinkedCalendar } from "../src/lib/api";

const api = vi.hoisted(() => ({
  calendarSyncStatus: vi.fn(),
  calendarSyncSignIn: vi.fn(async () => {}),
  calendarSyncCancelSignIn: vi.fn(async () => {}),
  calendarSyncSignOut: vi.fn(async () => {}),
  calendarSyncCalendars: vi.fn(),
  calendarSyncLink: vi.fn(async () => {}),
  calendarSyncUnlink: vi.fn(async () => {}),
  calendarSyncNow: vi.fn(async () => {}),
}));
vi.mock("../src/lib/api", () => api);
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(async () => {}) }));
const events = vi.hoisted(() => ({ changed: () => {} }));
vi.mock("../src/lib/listen-in-window", () => ({
  listenInWindow: async (_: string, handler: () => void) => {
    events.changed = handler;
    return () => {};
  },
}));

const { CalendarSettings } = await import("../src/CalendarSettings");

const WORK: LinkedCalendar = {
  id: 1,
  accountId: "g1",
  remoteId: "work@example.com",
  name: "Work",
  writable: true,
  lastSynced: "2027-01-04T09:00:00Z",
  error: null,
  signedOut: false,
  question: null,
  problems: [],
};
const STATUS: CalendarSyncStatus = {
  providers: ["google", "microsoft", "icloud"],
  accounts: [{ id: "g1", provider: "google", label: "ada@example.com" }],
  calendars: [],
  wikiIsSynced: false,
};

const show = async (status: Partial<CalendarSyncStatus> = {}) => {
  api.calendarSyncStatus.mockResolvedValue({ ...STATUS, ...status });
  render(<CalendarSettings />);
  await screen.findByText("Accounts");
  return userEvent.setup();
};
const account = () => within(screen.getByRole("group", { name: "ada@example.com" }));
const calendar = () => within(screen.getByRole("group", { name: "Work" }));

beforeEach(() => {
  vi.clearAllMocks();
  api.calendarSyncCalendars.mockResolvedValue([
    { id: "work@example.com", name: "Work", writable: true },
    { id: "holidays", name: "Holidays", writable: false },
  ]);
});
afterEach(cleanup);

it("links one calendar of an account", async () => {
  const user = await show();
  await user.click(account().getByRole("button", { name: "Choose calendars" }));
  await user.click(await account().findByRole("button", { name: "Link Work" }));
  expect(api.calendarSyncLink).toHaveBeenCalledExactlyOnceWith("g1", "work@example.com", "Work", true);
  expect(account().getByText("Read only")).toBeTruthy();
  // A second "Work" gets a longer name in the wiki.
  api.calendarSyncStatus.mockResolvedValue({ ...STATUS, calendars: [{ ...WORK, name: "Work (ada@example.com)" }] });
  events.changed();
  expect(await account().findByText("Linked")).toBeTruthy();
});

it("asks before linking a calendar to a wiki that others may see", async () => {
  const user = await show({ wikiIsSynced: true });
  await user.click(account().getByRole("button", { name: "Choose calendars" }));
  await user.click(await account().findByRole("button", { name: "Link Work" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  expect(dialog.getByText(/everyone you share it with/i)).toBeTruthy();
  expect(api.calendarSyncLink).not.toHaveBeenCalled();
  await user.click(dialog.getByRole("button", { name: "Link calendar" }));
  expect(api.calendarSyncLink).toHaveBeenCalledOnce();
});

it("signs in to iCloud with an app-specific password", async () => {
  const user = await show();
  await user.click(screen.getByRole("button", { name: "iCloud" }));
  await user.type(screen.getByLabelText("Apple Account email"), "ada@icloud.com");
  await user.type(screen.getByLabelText("App-specific password"), "abcd-efgh");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  expect(api.calendarSyncSignIn).toHaveBeenCalledExactlyOnceWith("icloud", "ada@icloud.com", "abcd-efgh");
  await waitFor(() => expect(screen.queryByLabelText("App-specific password")).toBeNull());
});

it("waits for the browser sign-in, which the user can cancel", async () => {
  let fail = (_: unknown) => {};
  api.calendarSyncSignIn.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
  const user = await show();
  await user.click(screen.getByRole("button", { name: "Google" }));
  expect(screen.getByText(/finish in your browser/i)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(api.calendarSyncCancelSignIn).toHaveBeenCalledOnce();
  fail("The sign-in was cancelled.");
  expect(await screen.findByRole("button", { name: "Google" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("offers only the services that this build can sign in to", async () => {
  await show({ providers: ["icloud"] });
  expect(screen.queryByRole("button", { name: "Google" })).toBeNull();
  expect(screen.getByRole("button", { name: "iCloud" })).toBeTruthy();
  api.calendarSyncStatus.mockResolvedValue({ ...STATUS, providers: [] });
  events.changed();
  expect(await screen.findByText("Calendar sync needs the desktop app.")).toBeTruthy();
});

it.each([
  ["deleteEvents", "Event notes gone from this wiki: 12. Delete their events in the calendar too?", "Delete events"],
  ["deleteNotes", "Events gone from the calendar: 12. Delete their notes in this wiki too?", "Delete event notes"],
  ["sendNotes", "Event notes from before you linked the calendar: 12. Send them to the calendar?", "Send events"],
] as const)("asks before a sync goes on to %s", async (ask, text, button) => {
  const user = await show({ calendars: [{ ...WORK, question: { ask, count: 12 } }] });
  expect(calendar().getByText(text)).toBeTruthy();
  await user.click(calendar().getByRole("button", { name: button }));
  expect(api.calendarSyncNow).toHaveBeenCalledExactlyOnceWith(1, { ask, count: 12 });
});

it("shows what went wrong and refreshes when a round ends", async () => {
  await show({ calendars: [{ ...WORK, error: "The calendar service answered 503.", problems: ["Tea: Bad time"] }] });
  expect(calendar().getByRole("alert").textContent).toContain("503");
  expect(calendar().getByText("Tea: Bad time")).toBeTruthy();
  api.calendarSyncStatus.mockResolvedValue({ ...STATUS, calendars: [WORK] });
  events.changed();
  await waitFor(() => expect(calendar().queryByRole("alert")).toBeNull());
});

it("unlinks a calendar and syncs all of them on request", async () => {
  const user = await show({ calendars: [WORK] });
  await user.click(screen.getByRole("button", { name: "Sync now" }));
  expect(api.calendarSyncNow).toHaveBeenCalledExactlyOnceWith(null, null);
  await user.click(calendar().getByRole("button", { name: "Unlink Work" }));
  expect(api.calendarSyncUnlink).toHaveBeenCalledExactlyOnceWith(1);
});
