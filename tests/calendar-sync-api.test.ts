import { expect, it, vi } from "vitest";

const invoke = vi.fn(async () => undefined);
vi.mock("../src/lib/tauri-invoke", () => ({ tauriInvoke: invoke }));

const api = await import("../src/lib/api");

it("calendar sync wrappers name the shell commands and the window where the wiki matters", async () => {
  const windowLabel = api.windowLabel();
  await api.calendarSyncStatus();
  await api.calendarSyncSignIn("icloud", "ada@icloud.com", "secret");
  await api.calendarSyncCancelSignIn();
  await api.calendarSyncSignOut("one");
  await api.calendarSyncCalendars("one");
  await api.calendarSyncLink("one", "work", "Work", true);
  await api.calendarSyncUnlink(1);
  await api.calendarSyncNow(null, { count: 6, ask: "deleteNotes" });
  expect(invoke.mock.calls).toEqual([
    ["calendar_sync_status", { windowLabel }],
    ["calendar_sync_sign_in", { provider: "icloud", email: "ada@icloud.com", password: "secret" }],
    ["calendar_sync_cancel_sign_in"],
    ["calendar_sync_sign_out", { accountId: "one" }],
    ["calendar_sync_calendars", { accountId: "one" }],
    ["calendar_sync_link", { accountId: "one", remoteId: "work", name: "Work", writable: true, windowLabel }],
    ["calendar_sync_unlink", { id: 1 }],
    ["calendar_sync_now", { id: null, agreed: { count: 6, ask: "deleteNotes" }, windowLabel }],
  ]);
});
