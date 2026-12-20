// Two people, side by side: an owner with a subscription shares a wiki with a
// friend on the free plan. Each runs their own app, signed in to their own
// account on the local Supabase stack. Needs the sync build (README.md,
// "Sync specs") and a 2600x880 Xvfb screen.
import { expect, test } from "@playwright/test";
import { tidFiles } from "../disk.ts";
import { button, shell, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import type { App } from "../harness.ts";
import { useApps } from "../harness.ts";
import { menu } from "../native.ts";
import { captureScreen, record, sideBySide } from "../screen.ts";
import { freeUser, paidUser, supabaseUrl, type TestSession } from "../supabase.ts";

test.skip(!supabaseUrl, "needs TIDDLY_SUPABASE_URL and the local Supabase stack");

const [owner, friend] = useApps(["owner", "friend"]) as [App, App];
const frame = (title: string) => `.tc-tiddler-frame[data-tiddler-title="${title}"]`;
const dirs = new Map<App, string>();
let friendEmail = "";
let stopRecording: () => Promise<void> = async () => {};

/** Google cannot be driven in a test: hand the app a session for the test account. */
async function signIn(app: App, session: TestSession) {
  const ok = await app.page.evaluate<boolean>(
    `(function () {
      var client = window.__tiddlySupabase;
      if (!client) return false;
      client.auth.setSession(${JSON.stringify(session)});
      return true;
    })()`,
  );
  expect(ok, "the app was built with VITE_E2E=1 and a Supabase project").toBe(true);
}

async function waitFor(scope: ReturnType<typeof shell>, text: string | RegExp, timeout = 20_000) {
  try {
    await expect.poll(() => scope.count({ text }), { timeout }).toBeGreaterThan(0);
  } catch {
    const dialogs = await scope.eval<string>(
      "return Array.from(doc.querySelectorAll('[role=dialog]')).map(function (d) { return d.textContent; }).join(' / ');",
    );
    throw new Error(`"${text}" did not show; open dialogs read: ${dialogs}`);
  }
}

async function openSyncPanel(app: App) {
  await menu(app.pid, 1, 4); // File > Sync…
  await expect.poll(() => shell(app.page).count({ role: "dialog", name: "Sync" })).toBe(1);
}

async function closeSyncPanel(app: App) {
  await shell(app.page).click(button("Close"));
  await expect.poll(() => shell(app.page).count({ role: "dialog", name: "Sync" })).toBe(0);
}

/** First run of sync on this device: create keys and acknowledge the recovery key. */
async function createKeys(app: App) {
  const ui = shell(app.page);
  await waitFor(ui, "Create your encryption keys");
  await ui.click(button("Create keys"));
  await waitFor(ui, "Save your recovery key");
  await ui.click(button("I saved my recovery key"));
}

async function openShare(app: App) {
  const ui = wiki(app.page);
  await ui.click(button("Share"));
  await expect.poll(() => ui.count({ role: "dialog", name: "Share this wiki" })).toBe(1);
}

async function closeShare(app: App) {
  const ui = wiki(app.page);
  await ui.press("Escape");
  await expect.poll(() => ui.count({ role: "dialog", name: "Share this wiki" })).toBe(0);
}

async function openTiddler(app: App, title: string) {
  const ui = wiki(app.page);
  await ui.press("Control+k");
  await ui.fill({ css: "[cmdk-input]" }, title);
  await ui.click({ role: "option", name: new RegExp(`^${title}`) });
  await expect.poll(() => ui.count({ css: frame(title) })).toBe(1);
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const bodyOf = (app: App, title: string) => () => wiki(app.page).text({ css: `${frame(title)} .ProseMirror` });

test.beforeAll(async () => {
  const ownerSession = await paidUser();
  const invited = await freeUser();
  friendEmail = invited.email;
  dirs.set(owner, await openNewWiki(owner, "team"));
  dirs.set(friend, await openNewWiki(friend, "mine"));
  await sideBySide([owner, friend]);
  stopRecording = record("two-user-collab");
  await signIn(owner, ownerSession);
  await signIn(friend, invited.session);
});

test.afterAll(async () => {
  await stopRecording();
});

test("the owner turns on sync and the friend sets up keys", async () => {
  await openSyncPanel(owner);
  await createKeys(owner);
  await shell(owner.page).click(button("Turn on sync for this wiki"));
  await waitFor(shell(owner.page), "Sync is on");
  await closeSyncPanel(owner);

  await openSyncPanel(friend);
  await createKeys(friend);
  await waitFor(shell(friend.page), "Turn on sync for this wiki");
  await closeSyncPanel(friend);
});

test("the owner invites the friend by email, and the friend accepts", async () => {
  await openShare(owner);
  const share = wiki(owner.page);
  await share.fill({ css: 'input[type="email"]' }, friendEmail);
  await share.click(button("Invite"));
  await waitFor(share, /Waiting for them to accept/);
  await captureScreen("two-user-01-invited", [
    "The left window (owner) shows the 'Share this wiki' dialog with the owner listed as 'Owner' and 'You'.",
    "Its Invites list shows the friend's e2e-…@test.local address with 'Editor · Waiting for them to accept'.",
  ]);
  await closeShare(owner);

  await openSyncPanel(friend);
  const panel = shell(friend.page);
  await waitFor(panel, /invited you to edit a wiki/);
  await panel.click(button("Accept"));
  await waitFor(panel, /Accepted\. The wiki appears here/);
  await closeSyncPanel(friend);
});

test("opening the share dialog shares the key, and the friend joins", async () => {
  await openShare(owner);
  const share = wiki(owner.page);
  await waitFor(share, friendEmail);
  await expect.poll(() => share.count({ text: /Waiting for them to accept/ })).toBe(0);
  await captureScreen("two-user-02-member", [
    "The owner's share dialog now lists the friend as a member with an 'Editor' badge, 'Safety number' and 'Remove'.",
    "No invites are waiting.",
  ]);
  await closeShare(owner);

  await openSyncPanel(friend);
  const panel = shell(friend.page);
  await waitFor(panel, /You already sync these wikis/);
  await panel.click(button(/Synced wiki created/));
  await waitFor(panel, "Sync is on");
  await closeSyncPanel(friend);
});

test("they edit the same note, see each other, and the owner sees the friend in activity", async () => {
  const ownerUi = wiki(owner.page);
  await ownerUi.click(button("New note"));
  await expect.poll(() => ownerUi.count({ css: frame("Untitled") })).toBe(1);
  await ownerUi.fill({ css: `${frame("Untitled")} .tc-title` }, "Meeting notes");
  await ownerUi.press("Enter");
  await expect.poll(() => ownerUi.count({ css: frame("Meeting notes") })).toBe(1);
  await ownerUi.caretAtEnd({ css: `${frame("Meeting notes")} .ProseMirror` });
  await ownerUi.type("Agenda");

  await expect
    .poll(() => tidFiles(dirs.get(friend) as string).get("Meeting notes")?.text ?? "", {
      message: "the note reaches the friend's folder",
      timeout: 30_000,
      intervals: [200],
    })
    .toContain("Agenda");

  await openTiddler(friend, "Meeting notes");
  const friendUi = wiki(friend.page);
  await friendUi.caretAtEnd({ css: `${frame("Meeting notes")} .ProseMirror` });
  await friendUi.type(" and actions");
  await expect
    .poll(bodyOf(owner, "Meeting notes"), {
      message: "the owner's open note updates",
      timeout: 30_000,
      intervals: [200],
    })
    .toContain("Agenda and actions");

  // The friend's editor still has focus: the owner sees who is editing.
  await expect
    .poll(() => ownerUi.count({ text: new RegExp(`^${escape(friendEmail)} is editing this`) }), {
      message: "the owner sees the editing notice",
      timeout: 20_000,
    })
    .toBeGreaterThan(0);
  await captureScreen("two-user-03-editing", [
    "Both windows show 'Meeting notes' reading 'Agenda and actions'.",
    "Above the owner's note body a muted strip reads '<friend email> is editing this. Changes merge, …'; the owner's header shows one avatar left of the Share icon.",
  ]);

  await openShare(owner);
  await ownerUi.click({ css: '[role="tab"]', text: "Activity" });
  await waitFor(ownerUi, new RegExp(`^${escape(friendEmail)} edited Meeting notes`));
  await captureScreen("two-user-04-activity", [
    "The owner's share dialog shows the Activity tab with a row '<friend email> edited Meeting notes' above 'You edited Meeting notes'.",
  ]);
  await closeShare(owner);
});
