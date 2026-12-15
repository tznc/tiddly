// Two devices, side by side: two real apps, each with its own home and app
// data, signed in to the same account on the local Supabase stack. Needs the
// sync build (README.md, "Sync specs") and a 2600x880 Xvfb screen.
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { tidFiles } from "../disk.ts";
import { button, shell, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import type { App } from "../harness.ts";
import { useApps } from "../harness.ts";
import { menu } from "../native.ts";
import { captureScreen, record, sideBySide } from "../screen.ts";
import { paidUser, supabaseUrl, type TestSession } from "../supabase.ts";

test.skip(!supabaseUrl, "needs TIDDLY_SUPABASE_URL and the local Supabase stack");

// The apps open links with xdg-open. A stand-in records the URL instead of
// starting a browser, so the spec can check where Google sign-in goes.
const bin = mkdtempSync(join(tmpdir(), "tiddly-e2e-bin-"));
const opened = join(bin, "opened.txt");
writeFileSync(join(bin, "xdg-open"), `#!/bin/sh\nprintf '%s\\n' "$1" >> "${opened}"\n`);
chmodSync(join(bin, "xdg-open"), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;

const [laptop, desktop] = useApps(["laptop", "desktop"]) as [App, App];
const PASSPHRASE = "correct horse battery staple";
const frame = (title: string) => `.tc-tiddler-frame[data-tiddler-title="${title}"]`;
const dirs = new Map<App, string>();
let session: TestSession;
let stopRecording: () => Promise<void> = async () => {};

/** Google cannot be driven in a test: hand the app a session for the test account. */
async function signIn(app: App) {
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

async function openSyncPanel(app: App) {
  await menu(app.pid, 1, 4); // File > Sync…
  await expect.poll(() => shell(app.page).count({ role: "dialog", name: "Sync" })).toBe(1);
}

async function closeSyncPanel(app: App) {
  await shell(app.page).click(button("Close"));
  await expect.poll(() => shell(app.page).count({ role: "dialog", name: "Sync" })).toBe(0);
}

async function waitForText(app: App, text: string | RegExp, scope = shell(app.page)) {
  try {
    await expect.poll(() => scope.count({ text }), { timeout: 20_000 }).toBeGreaterThan(0);
  } catch {
    const panel = await scope.eval<string>("return Array.from(doc.querySelectorAll('[role=dialog]')).map(function (d) { return d.textContent; }).join(' / ');");
    throw new Error(`"${text}" did not show; the panel reads: ${panel}`);
  }
}

/** Opens a tiddler through the command menu, as a user looking for it would. */
async function openTiddler(app: App, title: string) {
  const ui = wiki(app.page);
  await ui.press("Control+k");
  await ui.fill({ css: "[cmdk-input]" }, title);
  await ui.click({ role: "option", name: new RegExp(`^${title}`) });
  await expect.poll(() => ui.count({ css: frame(title) })).toBe(1);
}

const bodyOf = (app: App, title: string) => () => wiki(app.page).text({ css: `${frame(title)} .ProseMirror` });

test.beforeAll(async () => {
  session = await paidUser();
  dirs.set(laptop, await openNewWiki(laptop, "notes"));
  dirs.set(desktop, await openNewWiki(desktop, "notes"));
  await sideBySide([laptop, desktop]);
  stopRecording = record("two-device-sync");
});

test.afterAll(async () => {
  await stopRecording();
});

test("Continue with Google opens Google sign-in in the browser", async () => {
  await openSyncPanel(laptop);
  await waitForText(laptop, "Sign in with your Google account to sync.");
  await shell(laptop.page).click(button("Continue with Google"));
  await waitForText(laptop, "Finish signing in in your browser, then come back here.");
  await expect.poll(() => (existsSync(opened) ? readFileSync(opened, "utf8") : ""), { message: "a URL is opened" })
    .toContain("/auth/v1/authorize?provider=google");
  const url = new URL(readFileSync(opened, "utf8").trim());
  expect(url.searchParams.get("redirect_to")).toBe("tiddly://auth/callback");
  expect(url.searchParams.get("code_challenge_method")).toBe("s256");
  await captureScreen("two-device-00-google", [
    "The left window's Sync panel reads 'Finish signing in in your browser, then come back here.'",
    "A 'Continue with Google' button is shown under it.",
  ]);
  await closeSyncPanel(laptop);
});

test("the laptop creates keys and turns on sync", async () => {
  await signIn(laptop);
  await openSyncPanel(laptop);
  await waitForText(laptop, "Create your encryption keys");
  const ui = shell(laptop.page);
  await ui.fill({ css: "#sync-passphrase" }, PASSPHRASE);
  await ui.fill({ css: "#sync-passphrase-repeat" }, PASSPHRASE);
  await ui.click(button("Create keys"));
  await ui.click(button("Turn on sync for this wiki"));
  await waitForText(laptop, "Sync is on");
  await waitForText(laptop, /Up to date/);
  await captureScreen("two-device-01-laptop-on", [
    "Two app windows sit side by side; the left one (laptop) shows the Sync panel titled 'Sync is on'.",
    "The right window (desktop) shows its own wiki with no Sync panel.",
  ]);
});

test("the desktop restores the keys and joins the same wiki", async () => {
  await signIn(desktop);
  await openSyncPanel(desktop);
  await waitForText(desktop, "Create your encryption keys");
  const ui = shell(desktop.page);
  await ui.click(button("I already use sync on another device"));
  await ui.fill({ css: "#sync-passphrase" }, PASSPHRASE);
  await ui.click(button("Restore keys"));
  await waitForText(desktop, /You already sync these wikis/);
  await captureScreen("two-device-02-desktop-picks", [
    "The right window's Sync panel lists one 'Synced wiki created …' button.",
    "It also offers 'Upload as a new synced wiki'.",
  ]);
  await ui.click(button(/Synced wiki created/));
  await waitForText(desktop, "Sync is on");
  await closeSyncPanel(laptop);
  await closeSyncPanel(desktop);
});

test("a note written on the laptop appears on the desktop", async () => {
  const ui = wiki(laptop.page);
  await ui.click(button("New note"));
  await expect.poll(() => ui.count({ css: frame("Untitled") })).toBe(1);
  await ui.fill({ css: `${frame("Untitled")} .tc-title` }, "Shopping list");
  await ui.press("Enter");
  await expect.poll(() => ui.count({ css: frame("Shopping list") })).toBe(1);
  await ui.caretAtEnd({ css: `${frame("Shopping list")} .ProseMirror` });
  await ui.type("Buy oat milk");

  const typed = Date.now();
  await expect
    .poll(() => tidFiles(dirs.get(desktop) as string).get("Shopping list")?.text ?? "", {
      message: "the note reaches the desktop's folder",
      timeout: 30_000,
      intervals: [100],
    })
    .toContain("Buy oat milk");
  console.log(`[two-device] laptop → desktop .tid file: ${Date.now() - typed} ms after typing`);

  await openTiddler(desktop, "Shopping list");
  await expect.poll(bodyOf(desktop, "Shopping list")).toContain("Buy oat milk");
  await captureScreen("two-device-03-laptop-to-desktop", [
    "Both windows show an open note titled 'Shopping list'.",
    "Both note bodies read 'Buy oat milk'.",
  ]);
});

test("an edit on the desktop appears in the laptop's open note", async () => {
  const ui = wiki(desktop.page);
  await ui.caretAtEnd({ css: `${frame("Shopping list")} .ProseMirror` });
  await ui.type(" and bread");

  const typed = Date.now();
  await expect
    .poll(bodyOf(laptop, "Shopping list"), { message: "the laptop's open note updates", timeout: 30_000, intervals: [100] })
    .toContain("Buy oat milk and bread");
  console.log(`[two-device] desktop → laptop open note: ${Date.now() - typed} ms after typing`);
  await captureScreen("two-device-04-desktop-to-laptop", [
    "Both windows show the 'Shopping list' note.",
    "Both note bodies read 'Buy oat milk and bread'.",
  ]);
});
