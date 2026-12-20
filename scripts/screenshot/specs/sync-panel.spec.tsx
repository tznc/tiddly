import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, it } from "vitest";

import type { SyncStatus } from "../../../src/lib/api";
import type { SyncDriverState } from "../../../src/sync/driver";
import { SyncPanel, type SyncPanelActions } from "../../../src/sync/SyncPanel";
import { captureDocument } from "../capture";

// The panel needs a Supabase session to reach most states, which the jsdom
// harness has no server for, so each state is rendered from driver state.
const state = (status: Partial<SyncStatus>, extra: Partial<SyncDriverState> = {}): SyncDriverState => ({
  status: {
    signedIn: true,
    keysReady: true,
    linkedWikiId: null,
    pending: 0,
    nextRoundAt: null,
    queuePosition: null,
    ...status,
  },
  syncing: false,
  lastError: null,
  lastReport: null,
  lastSyncedAt: null,
  ...extra,
});

const noop = async () => {};
const actions: SyncPanelActions = {
  signInWithGoogle: noop,
  setupKeys: async () => "7KQ4-M2XD-9RTB-HW3N-P6VC-J8FZ-0SGA-5YEK",
  restoreKeys: noop,
  requestLink: async () => "7KQ4-M2XD-9RTB",
  finishLink: async () => false,
  approveLink: noop,
  listDevices: async () => [
    { id: "d-this", kind: "device", createdAt: "2026-12-01T10:00:00Z", thisDevice: true },
    { id: "d-recovery", kind: "recovery", createdAt: "2026-12-01T10:00:00Z", thisDevice: false },
    { id: "d-old", kind: "device", createdAt: "2026-12-05T09:30:00Z", thisDevice: false },
  ],
  unlinkDevice: noop,
  enable: noop,
  listWikis: async () => [],
  join: noop,
  syncNow: () => {},
  openWeb: noop,
  signOut: noop,
};

const show = (s: SyncDriverState) => render(<SyncPanel open onOpenChange={() => {}} state={s} actions={actions} />);

afterEach(cleanup);

it("captures sign-in", async () => {
  show(state({ signedIn: false, keysReady: false }));
  const user = userEvent.setup();
  await captureDocument(document, {
    name: "sync-panel-01-signed-out",
    expectations: [
      "A panel titled 'Sync' slides in from the right over a dimmed page.",
      "It shows a 'Sign in' step reading 'Sign in with your Google account to sync.' and a 'Continue with Google' button.",
    ],
  });
  await user.click(screen.getByRole("button", { name: "Continue with Google" }));
  await screen.findByText("Finish signing in in your browser, then come back here.");
  await captureDocument(document, {
    name: "sync-panel-02-finish-in-browser",
    expectations: ["The text now reads 'Finish signing in in your browser, then come back here.'"],
  });
}, 60000);

it("captures key setup, the recovery key and restore", async () => {
  const view = show(state({ keysReady: false }));
  const user = userEvent.setup();
  await captureDocument(document, {
    name: "sync-panel-03-create-keys",
    expectations: [
      "A 'Create your encryption keys' step says notes are encrypted on this device and that a recovery key comes next.",
      "No passphrase fields: only a 'Create keys' button, an 'I already use sync on another device' link and 'Sign out' in the footer.",
    ],
  });
  await user.click(screen.getByRole("button", { name: "Create keys" }));
  await screen.findByText("7KQ4-M2XD-9RTB-HW3N-P6VC-J8FZ-0SGA-5YEK");
  view.rerender(<SyncPanel open onOpenChange={() => {}} state={state({})} actions={actions} />);
  await captureDocument(document, {
    name: "sync-panel-04-save-recovery-key",
    expectations: [
      "A 'Save your recovery key' step shows the key 7KQ4-M2XD-9RTB-HW3N-P6VC-J8FZ-0SGA-5YEK in a monospace box.",
      "'Copy' and 'I saved my recovery key' buttons are visible below the key.",
    ],
  });
  await user.click(screen.getByRole("button", { name: "I saved my recovery key" }));
  await screen.findByRole("button", { name: "Turn on sync for this wiki" });
  cleanup();

  show(state({ keysReady: false }));
  await user.click(screen.getByRole("button", { name: "I already use sync on another device" }));
  await screen.findByText("7KQ4-M2XD-9RTB");
  await captureDocument(document, {
    name: "sync-panel-05-link-this-device",
    expectations: [
      "A 'Link this device' step tells the user to enter the code on a device that already syncs, and says it is waiting for approval.",
      "The code 7KQ4-M2XD-9RTB is shown large in a monospace box, with 'Use my recovery key instead' and 'This is my first device' links below.",
    ],
  });
  await user.click(screen.getByRole("button", { name: "Use my recovery key instead" }));
  await user.type(screen.getByLabelText("Recovery key"), "7KQ4-M2XD-9RTB-HW3N-P6VC-J8FZ-0SGA-5YEK");
  await captureDocument(document, {
    name: "sync-panel-06-restore-keys",
    expectations: [
      "The step reads 'Restore your keys' and asks for the recovery key saved at setup.",
      "A 'Recovery key' field holds the typed key in a monospace font, with a 'Restore keys' button.",
    ],
  });
}, 60000);

it("captures the device list and unlinking", async () => {
  show(state({ linkedWikiId: "w1" }, { lastSyncedAt: Date.now() }));
  const user = userEvent.setup();
  await screen.findByText("This device");
  await captureDocument(document, {
    name: "sync-panel-07a-devices",
    expectations: [
      "A 'Devices' section lists 'This device', 'Recovery key' and 'Device linked 5 Dec 2026' in a bordered list.",
      "Only the 'Device linked 5 Dec 2026' row has an 'Unlink' button; a 'Link a new device' button sits below the list.",
    ],
  });
  await user.click(screen.getByRole("button", { name: "Unlink" }));
  await screen.findByText("Unlink this device?");
  await captureDocument(document, {
    name: "sync-panel-07b-unlink-confirm",
    expectations: [
      "A centered dialog titled 'Unlink this device?' explains the device can no longer read anything written afterwards.",
      "The dialog has 'Cancel' and 'Unlink device' buttons.",
    ],
  });
}, 60000);

it("captures approving a new device", async () => {
  show(state({ linkedWikiId: "w1" }, { lastSyncedAt: Date.now() }));
  const user = userEvent.setup();
  await screen.findByText("This device");
  await user.click(screen.getByRole("button", { name: "Link a new device" }));
  await user.type(screen.getByLabelText("Code shown on the new device"), "7KQ4-M2XD-9RTB");
  await captureDocument(document, {
    name: "sync-panel-07-approve-device",
    expectations: [
      "Below the device list, a 'Code shown on the new device' field holds 7KQ4-M2XD-9RTB in monospace.",
      "An 'Approve' button sits under the field; 'Sign out' stays in the footer.",
    ],
  });
  await user.click(screen.getByRole("button", { name: "Approve" }));
  await screen.findByText("Device linked. It can now sync your wikis.");
  await captureDocument(document, {
    name: "sync-panel-08-device-approved",
    expectations: [
      "Under the device list, the form is replaced by the text 'Device linked. It can now sync your wikis.'",
    ],
  });
}, 60000);

it("captures enabling, subscribing and the linked status", async () => {
  show(state({}));
  await screen.findByRole("button", { name: "Turn on sync for this wiki" });
  await captureDocument(document, {
    name: "sync-panel-09-turn-on",
    expectations: [
      "A 'Sync this wiki' step explains the wiki is encrypted on this device before upload.",
      "A 'Turn on sync for this wiki' button is visible.",
    ],
  });
  cleanup();

  show(state({ linkedWikiId: "w1" }, { lastError: "payment_required" }));
  await captureDocument(document, {
    name: "sync-panel-10-subscribe",
    expectations: [
      "A 'Sync needs a subscription' step says notes stay on this device either way.",
      "A 'Subscribe' button is visible.",
    ],
  });
  cleanup();

  show(state({ linkedWikiId: "w1", pending: 3 }, { lastSyncedAt: Date.now() }));
  await captureDocument(document, {
    name: "sync-panel-11-linked",
    expectations: [
      "The step is titled 'Sync is on' and says '3 changes waiting to upload'.",
      "'Sync now' and 'Manage subscription' buttons sit side by side, with 'Sign out' in the footer.",
    ],
  });
}, 60000);

it("captures free-plan limits", async () => {
  const next = new Date(Date.now() + 40 * 60_000).toISOString();
  const view = show(
    state({ linkedWikiId: "w1", pending: 2, nextRoundAt: next, queuePosition: 2 }, { lastError: "rate_limited" }),
  );
  await screen.findByText("Waiting for the next free sync");
  await captureDocument(document, {
    name: "sync-panel-20-free-next-round",
    expectations: [
      "A 'Waiting for the next free sync' step says free sync runs once an hour, 2 changes wait for a clock time, and this wiki is 2nd in line.",
      "An 'Upgrade for instant sync' button sits under the text; the Devices list follows below.",
    ],
  });
  view.rerender(
    <SyncPanel
      open
      onOpenChange={() => {}}
      state={state({ linkedWikiId: "w1" }, { lastError: "quota_exceeded" })}
      actions={actions}
    />,
  );
  await screen.findByText("Free sync storage is full");
  await captureDocument(document, {
    name: "sync-panel-21-free-quota-full",
    expectations: ["A 'Free sync storage is full' step mentions the 10 MB free plan and shows an 'Upgrade' button."],
  });
  view.rerender(
    <SyncPanel open onOpenChange={() => {}} state={state({}, { lastError: "wiki_limit" })} actions={actions} />,
  );
  await screen.findByText("The free plan syncs 2 wikis");
  await captureDocument(document, {
    name: "sync-panel-22-free-wiki-limit",
    expectations: [
      "A 'The free plan syncs 2 wikis' step says to upgrade to sync more wikis, with an 'Upgrade' button.",
    ],
  });
}, 60000);
