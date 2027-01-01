import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";

import App from "../../../src/App";
import type { CollabMember, CollabWikiInvite } from "../../../src/lib/api";
import type { SyncDriverState } from "../../../src/sync/driver";
import { SyncPanel, type SyncPanelActions } from "../../../src/sync/SyncPanel";
import { twPutTiddler } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const members: CollabMember[] = [
  { userId: "u-olive", role: "owner", displayName: "Olive Owner", email: "olive@example.com", isMe: true },
  { userId: "u-gina", role: "editor", displayName: "Gina Google", email: "gina@example.com", isMe: false },
  { userId: "u-vic", role: "viewer", displayName: "vic@example.com", email: "vic@example.com", isMe: false },
];
let invites: CollabWikiInvite[] = [
  { id: "i-1", email: "sam@example.com", role: "editor", accepted: false, acceptedBy: null },
  { id: "i-0", email: "ana@example.com", role: "viewer", accepted: true, acceptedBy: "u-ana" },
];

afterEach(cleanup);

it("captures the share dialog for the wiki owner", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  const bridge = (window as unknown as { __TW_TAURI_BRIDGE__: Record<string, unknown> }).__TW_TAURI_BRIDGE__;
  Object.assign(bridge, {
    collab_members: async () => members,
    collab_wiki_invites: async () => invites,
    collab_add_accepted: async () => null,
    collab_invite: async (email: string, role: "editor" | "viewer") => {
      invites = [...invites, { id: `i-${invites.length + 1}`, email, role, accepted: false }];
      return "ok";
    },
    sync_safety_number: async () => ["05219 71734 28561 90372 66104 38259 81427 50936 12748 33590 47216 08813", false],
  });

  await iframeQueries.findByRole("button", { name: "Share" });
  await captureDocument(iframeDoc, {
    name: "collab-share-00-header-button",
    expectations: ["The top bar, right of the wiki name, has a people icon button (Share)."],
  });
  await user.click(iframeQueries.getByRole("button", { name: "Share" }));
  await iframeQueries.findByText("Gina Google");
  await captureDocument(iframeDoc, {
    name: "collab-share-01-members",
    expectations: [
      "A 'Share this wiki' dialog lists three members with name, email and a role badge; Olive Owner also has a 'You' badge.",
      "Gina and vic rows have 'Safety number' and 'Remove' buttons; Olive's row has neither.",
      "Below the list: an Email field, a Role select showing 'Editor', an 'Invite' button, and an Invites list with sam@example.com 'Waiting for them to accept' and ana@example.com 'Accepted, waiting for you to add them' with a 'Compare and add' button.",
    ],
  });

  await user.click(iframeQueries.getByRole("button", { name: "Compare and add" }));
  await iframeQueries.findByText(/05219 71734/);
  await captureDocument(iframeDoc, {
    name: "collab-share-01b-add",
    expectations: [
      "A box explains comparing the number with ana@example.com and shows the safety number, with 'Numbers match, add' and 'Close' buttons.",
    ],
  });
  await user.click(iframeQueries.getByRole("button", { name: "Close" }));

  await user.type(iframeQueries.getByLabelText("Email"), "rae@example.com");
  await user.selectOptions(iframeQueries.getByLabelText("Role"), "viewer");
  await user.click(iframeQueries.getByRole("button", { name: "Invite" }));
  await iframeQueries.findByText("rae@example.com");
  const gina = iframeQueries.getByText("Gina Google").closest("li") as HTMLElement;
  await user.click(within(gina).getByRole("button", { name: "Remove" }));
  await iframeQueries.findByText(/loses access/);
  await captureDocument(iframeDoc, {
    name: "collab-share-02-invited-and-remove-confirm",
    expectations: [
      "The Invites list now also shows rae@example.com as 'Viewer · Waiting for them to accept', and the Email field is empty again.",
      "A bordered confirm box says Gina Google loses access and the wiki gets a new key, with 'Remove Gina Google' and 'Keep' buttons.",
    ],
  });

  await user.click(iframeQueries.getByRole("button", { name: "Keep" }));
  await user.click(within(gina).getByRole("button", { name: "Safety number" }));
  await iframeQueries.findByText(/05219 71734/);
  await captureDocument(iframeDoc, {
    name: "collab-share-03-safety-number",
    expectations: [
      "A box explains comparing the number with Gina Google and shows a 60-digit safety number in 12 groups of 5 in a monospace block.",
      "It has a 'Mark as verified' button with a shield icon and a 'Close' button.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 120000);

it("captures an invite in the invitee's Sync panel", async () => {
  const noop = async () => {};
  let accepted = false;
  const actions = {
    listDevices: async () => [{ id: "d-this", kind: "device", createdAt: "2026-12-01T10:00:00Z", thisDevice: true }],
    listWikis: async () => [],
    listInvites: async () => [
      { id: "i-1", wikiId: "w9", role: "editor", invitedByEmail: "olive@example.com", invitedBy: "u-olive", accepted },
    ],
    safetyNumber: async () => ["05219 71734 28561 90372 66104 38259 81427 50936 12748 33590 47216 08813", false],
    acceptInvite: async () => {
      accepted = true;
    },
    syncNow: () => {},
  } as unknown as SyncPanelActions;
  for (const key of [
    "signInWithGoogle",
    "restoreKeys",
    "approveLink",
    "unlinkDevice",
    "enable",
    "join",
    "openBilling",
    "signOut",
  ])
    (actions as unknown as Record<string, unknown>)[key] = noop;
  const state: SyncDriverState = {
    status: { signedIn: true, keysReady: true, linkedWikiId: null, pending: 0 },
    syncing: false,
    lastError: null,
    lastReport: null,
    lastSyncedAt: null,
  };
  render(<SyncPanel open onOpenChange={() => {}} state={state} actions={actions} />);
  const user = userEvent.setup();
  await screen.findByText(/olive@example.com invited you to edit a wiki/);
  await captureDocument(document, {
    name: "collab-share-04-invitee-invite",
    expectations: [
      "The Sync panel shows an 'Invites' section reading 'olive@example.com invited you to edit a wiki.' with an 'Accept' button.",
      "The 'Sync this wiki' step and the Devices list are still shown.",
    ],
  });
  await user.click(screen.getByRole("button", { name: "Accept" }));
  await screen.findByText(/05219 71734/);
  await captureDocument(document, {
    name: "collab-share-05-invitee-accepted",
    expectations: [
      "The invite row now says it was accepted and the wiki appears once olive@example.com adds you; no Accept button.",
      "Below that, one sentence says to read the number to the person who invited you, above a 60-digit safety number in a monospace block.",
    ],
  });
}, 60000);

it("captures presence: who is here and who edits this tiddler", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeWin, iframeBody, iframeQueries, user } = await wiki.open();
  const bridge = (window as unknown as { __TW_TAURI_BRIDGE__: Record<string, unknown> }).__TW_TAURI_BRIDGE__;
  Object.assign(bridge, { collab_members: async () => members });

  const reported: unknown[] = [];
  const onMessage = (event: MessageEvent) =>
    event.data?.type === "tiddly:presence-state" && reported.push(event.data.editing);
  window.addEventListener("message", onMessage);
  const frame = await waitFor(
    () => {
      const el = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="GettingStarted"] .ProseMirror');
      expect(el).toBeTruthy();
      return el as HTMLElement;
    },
    { timeout: 15000 },
  );
  await user.click(frame);
  await waitFor(() => expect(reported).toContain("GettingStarted"));
  window.removeEventListener("message", onMessage);

  const state = (editing: string | null) => JSON.stringify({ editing });
  iframeWin.postMessage(
    {
      type: "tiddly:presence-peers",
      peers: [
        { key: "k1", userId: "u-gina", deviceId: "d1", state: state("GettingStarted") },
        { key: "k2", userId: "u-vic", deviceId: "d2", state: state(null) },
      ],
    },
    "*",
  );
  await iframeQueries.findByRole("group", { name: "Also here: Gina Google, vic@example.com" });
  await iframeQueries.findByText(/Gina Google is editing this/);
  await captureDocument(iframeDoc, {
    name: "collab-share-06-presence",
    expectations: [
      "The top bar shows two small round avatars, 'GG' and 'V', just left of the Share (people) icon.",
      "Above the GettingStarted body, a muted rounded strip reads 'Gina Google is editing this. Changes merge, but you may overwrite each other's wording.'",
    ],
  });
  wiki.disposeWikiShellIframe();
}, 120000);

it("captures the activity feed and opens a tiddler from it", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();
  const bridge = (window as unknown as { __TW_TAURI_BRIDGE__: Record<string, unknown> }).__TW_TAURI_BRIDGE__;
  Object.assign(bridge, { collab_members: async () => members, collab_wiki_invites: async () => [] });
  await twPutTiddler("Launch plan", { text: "Ship it." });
  await twPutTiddler("Launch plan", { text: "Ship it on Friday." });

  await user.click(await iframeQueries.findByRole("button", { name: "Share" }));
  await user.click(await iframeQueries.findByRole("tab", { name: "Activity" }));
  const row = await iframeQueries.findByRole("button", { name: "Launch plan" });
  await captureDocument(iframeDoc, {
    name: "collab-share-07-activity",
    expectations: [
      "The share dialog's 'Activity' tab is selected (underlined) next to 'Members'.",
      "A list reads 'You edited Launch plan' as one row (two saves folded) with a date and time on the right; 'Launch plan' is a link-like button.",
    ],
  });
  await user.click(row);
  await waitFor(() =>
    expect(iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Launch plan"]')).toBeTruthy(),
  );
  expect(iframeQueries.queryByRole("dialog")).toBeNull();
  wiki.disposeWikiShellIframe();
}, 120000);
