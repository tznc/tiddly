// Two devices, side by side: two real apps, each with its own home and app
// data, signed in to the same account on the local Supabase stack. Needs the
// sync build (README.md, "Sync specs") and a 2600x880 Xvfb screen.
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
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
import { paidUser, storedAssets, supabaseUrl, type TestSession } from "../supabase.ts";

test.skip(!supabaseUrl, "needs TIDDLY_SUPABASE_URL and the local Supabase stack");

// The apps open links with xdg-open. A stand-in records the URL instead of
// starting a browser, so the spec can check where Google sign-in goes.
const bin = mkdtempSync(join(tmpdir(), "tiddly-e2e-bin-"));
const opened = join(bin, "opened.txt");
writeFileSync(join(bin, "xdg-open"), `#!/bin/sh\nprintf '%s\\n' "$1" >> "${opened}"\n`);
chmodSync(join(bin, "xdg-open"), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;

const [laptop, desktop] = useApps(["laptop", "desktop"]) as [App, App];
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
    const panel = await scope.eval<string>(
      "return Array.from(doc.querySelectorAll('[role=dialog]')).map(function (d) { return d.textContent; }).join(' / ');",
    );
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
  await expect
    .poll(() => (existsSync(opened) ? readFileSync(opened, "utf8") : ""), { message: "a URL is opened" })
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

test("the laptop creates keys, shows its recovery key once and turns on sync", async () => {
  await signIn(laptop);
  await openSyncPanel(laptop);
  await waitForText(laptop, "Create your encryption keys");
  const ui = shell(laptop.page);
  await ui.click(button("Create keys"));
  await waitForText(laptop, "Save your recovery key");
  const recoveryKey = (await ui.text({ css: "[role=dialog] code" })).replace(/\s+/g, "");
  expect(recoveryKey).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){7}$/);
  await captureScreen("two-device-01-recovery-key", [
    "The left window's Sync panel reads 'Save your recovery key' above a monospace key in eight groups of four characters.",
    "It offers a copy button and 'I saved my recovery key'.",
  ]);
  await ui.click(button("I saved my recovery key"));
  await ui.click(button("Turn on sync for this wiki"));
  await waitForText(laptop, "Sync is on");
  await waitForText(laptop, /Up to date/);
});

test("the desktop shows a code, the laptop approves it, and the desktop joins the same wiki", async () => {
  await signIn(desktop);
  await openSyncPanel(desktop);
  await waitForText(desktop, "Create your encryption keys");
  const ui = shell(desktop.page);
  await ui.click(button("I already use sync on another device"));
  await waitForText(desktop, "Link this device");
  let code = "";
  await expect
    .poll(async () => (code = (await ui.text({ css: "[role=dialog] code" })).trim()), {
      message: "the desktop shows a link code",
    })
    .toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);

  const approver = shell(laptop.page);
  await approver.click(button("Link a new device"));
  await approver.fill({ css: "#sync-link-code" }, code);
  await captureScreen("two-device-02-link-code", [
    "The right window (desktop) shows 'Link this device' with a code in three groups of four characters.",
    "The left window (laptop) has the same code typed into 'Code shown on the new device' above an 'Approve' button.",
  ]);
  await approver.click(button("Approve"));
  await waitForText(laptop, "Device linked. It can now sync your wikis.");

  await waitForText(desktop, /You already sync these wikis/);
  await captureScreen("two-device-03-desktop-picks", [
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
  await captureScreen("two-device-04-laptop-to-desktop", [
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
    .poll(bodyOf(laptop, "Shopping list"), {
      message: "the laptop's open note updates",
      timeout: 30_000,
      intervals: [100],
    })
    .toContain("Buy oat milk and bread");
  console.log(`[two-device] desktop → laptop open note: ${Date.now() - typed} ms after typing`);
  await captureScreen("two-device-05-desktop-to-laptop", [
    "Both windows show the 'Shopping list' note.",
    "Both note bodies read 'Buy oat milk and bread'.",
  ]);
});

/** A small striped PNG, so the synced image is easy to recognise on screen. */
function testCard(width: number, height: number): Buffer {
  const colors = [
    [0xe6, 0x39, 0x46],
    [0xf4, 0xa2, 0x61],
    [0x2a, 0x9d, 0x8f],
    [0x26, 0x46, 0x53],
  ];
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = colors[Math.floor((x / width) * colors.length)] as number[];
      rows.set([r as number, g as number, b as number], y * (width * 3 + 1) + 1 + x * 3);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("an image added on the laptop reaches the desktop as an encrypted asset", async () => {
  const png = testCard(480, 160);
  const laptopDir = dirs.get(laptop) as string;
  // Another program drops an image tiddler into the laptop's wiki folder.
  writeFileSync(
    join(laptopDir, "tiddlers", "Test card.tid"),
    `title: Test card\ntype: image/png\n\n${png.toString("base64")}\n`,
  );
  await laptop.page.evaluate(
    `document.querySelector("iframe").contentWindow.postMessage({ type: "tiddly:window-focused" }, "*")`,
  );

  await expect
    .poll(() => tidFiles(dirs.get(desktop) as string).get("Test card")?.fields.type ?? "", {
      message: "the image reaches the desktop's folder",
      timeout: 90_000,
      intervals: [500],
    })
    .toBe("image/png");
  expect(
    tidFiles(dirs.get(desktop) as string)
      .get("Test card")
      ?.text.trim(),
  ).toBe(png.toString("base64"));

  // The server holds the bytes only as ciphertext.
  const stored = await storedAssets();
  expect(stored.length).toBeGreaterThan(0);
  for (const object of stored) {
    expect(object.includes(Buffer.from("IHDR")), "no PNG structure in Storage").toBe(false);
  }

  await openTiddler(laptop, "Test card");
  await openTiddler(desktop, "Test card");
  await expect.poll(() => wiki(desktop.page).count({ css: `${frame("Test card")} .tc-tiddler-body img` })).toBe(1);
  await captureScreen("two-device-06-image", [
    "Both windows show an open tiddler titled 'Test card'.",
    "Both show the same image: four vertical colour stripes (red, orange, teal, dark blue).",
  ]);
});
