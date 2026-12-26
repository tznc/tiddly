// The bed: the release shell (vite build, previews off) in real Chromium, over the real Rust core.
import { fork } from "node:child_process";
import { mkdirSync, openSync, readFileSync, existsSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { writeFixture } from "./fixture.mjs";
import { countListeners } from "./invariants.mjs";
export const R = new URL(".", import.meta.url).pathname;
const require = createRequire(R + "src/package.json");
const { chromium } = require("@playwright/test");
export const URL_ = "http://tiddly.localhost/";

// Playwright asserts on a routed request whose renderer died; do not take the whole run down for it.
process.on("uncaughtException", (e) => { if (/InterceptionId|Target crashed/.test(e.message)) return; console.error(e); process.exit(2); });

export const startHost = async (tag) => {
  const tmp = `${R}tmp/${tag}`;
  mkdirSync(tmp, { recursive: true });
  const log = openSync(`${R}logs/rust-${tag}.log`, "a");
  const child = fork(R + "host.mjs", [], { env: { ...process.env, TMPDIR: tmp }, stdio: ["ignore", log, log, "ipc"] });
  let next = 0;
  const pending = new Map();
  child.on("message", (m) => { pending.get(m.id)?.(m); pending.delete(m.id); });
  child.on("exit", () => { for (const done of pending.values()) done({ ok: false, error: "rust host exited" }); });
  const call = (cmd, args) => new Promise((done) => { const id = ++next; pending.set(id, done); child.send({ id, cmd, args }); });
  const invoke = async (cmd, args) => { const m = await call(cmd, args); if (!m.ok) throw new Error(m.error); return m.value; };
  return { call, invoke, tmp, stop: () => new Promise((r) => { if (child.exitCode !== null) return r(); child.once("exit", r); child.kill(); }) };
};

const INIT = () => {
  let nextId = 1;
  window.__TAURI_INTERNALS__ = {
    invoke: async (cmd, args = {}) => {
      if (cmd === "plugin:event|listen") return nextId++;
      if (cmd.startsWith("plugin:")) return null;
      const m = await window.__rust(cmd, args);
      if (!m.ok) throw m.error;
      return m.value;
    },
    transformCallback: (cb) => { const id = nextId++; window[`_${id}`] = cb; return id; },
    unregisterCallback: () => {},
    convertFileSrc: (p) => p,
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
};

/** Errors the app logs on purpose or that the bed itself causes. */
const BENIGN = /Permissions policy violation: unload|Semantic search|favicon|ResizeObserver loop|Failed to load resource: net::ERR_(FILE_NOT_FOUND|FAILED)|\[tiddly\] iframe onLoad/;

export const createBed = async ({ tag = `run-${process.pid}`, viewport = { width: 1280, height: 800 } } = {}) => {
  let browser, crashed = false, context, page, host, hostN = 0, root;
  const problems = []; // { kind, text } since the last drain
  const commands = []; // bridge commands since the last drain

  const openPage = async () => {
    context = await browser.newContext({ viewport, acceptDownloads: true });
    page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("crash", () => { crashed = true; });
    await page.route(URL_ + "**", (route) => {
      const path = new URL(route.request().url()).pathname;
      const file = R + "dist" + (path === "/" ? "/index.html" : decodeURIComponent(path));
      if (!existsSync(file)) return route.fulfill({ status: 404, body: "" });
      const type = { js: "text/javascript", mjs: "text/javascript", css: "text/css", html: "text/html", svg: "image/svg+xml", woff2: "font/woff2" }[file.split(".").pop()] ?? "application/octet-stream";
      route.fulfill({ status: 200, contentType: type, body: readFileSync(file) });
    });
    await page.exposeFunction("__rust", async (cmd, args) => { commands.push(cmd); return host.call(cmd, args); });
    await page.addInitScript(INIT);
    await page.addInitScript(countListeners);
    await page.addInitScript(() => {
      window.addEventListener("unhandledrejection", (e) => console.error("unhandledrejection: " + (e.reason?.stack ?? e.reason)));
    });
    page.on("pageerror", (e) => problems.push({ kind: "pageerror", text: String(e.stack ?? e).slice(0, 400) }));
    page.on("console", (m) => {
      if (m.type() === "error" && m.text().startsWith("Warning: ")) return;
      if (m.type() === "error" && !BENIGN.test(m.text())) problems.push({ kind: "console", text: m.text().slice(0, 400) });
    });
    page.on("dialog", (d) => { if (d.type() === "beforeunload") { commands.push("beforeunload-prompt"); return void d.accept().catch(() => {}); } problems.push({ kind: "native-dialog", text: d.message() }); d.dismiss().catch(() => {}); });
    await page.goto(URL_, { timeout: 45000, waitUntil: "domcontentloaded" });
    await ready();
  };

  const frame = () => page.frames().find((f) => f.url().includes("/wiki/index.html"));
  const ready = async () => {
    await page.waitForSelector('iframe[aria-label="TiddlyWiki"]', { timeout: 30000 });
    for (let i = 0; i < 300; i++) {
      const ok = await frame()?.evaluate(() => !!window.$tw?.wiki?.getTiddler("Plain note")?.fields?.text && window.$tw.syncer?.numTasksInProgress === 0).catch(() => false);
      if (ok) { await page.waitForTimeout(400); return; }
      await page.waitForTimeout(100);
    }
    throw new Error("wiki did not load");
  };

  const bed = {
    get page() { return page; },
    get frame() { return frame(); },
    get root() { return root; },
    get host() { return host; },
    commands,
    problems,
    ready,
    /** The renderer died (on this shared machine usually for lack of memory). */
    get crashed() { return crashed; },
    /** A new wiki from the fixture, a new Rust core and a new browser profile. */
    async reset(extra = []) {
      // Booting the 27 MB wiki is where the renderer is most often killed for memory: try three times.
      for (let tries = 1; ; tries++) {
        try { return await bed.resetOnce(extra); }
        catch (e) { if (!crashed || tries >= 3) throw e; await new Promise((r) => setTimeout(r, 15000)); }
      }
    },
    /** Gives up on a hung page: every pending call rejects and `crashed` is true. */
    kill() { crashed = true; void browser?.close().catch(() => {}); },
    async resetOnce(extra) {
      // A new browser each time: it frees the renderer's memory and survives a crash.
      await browser?.close().catch(() => {});
      browser = await chromium.launch({ args: ["--disable-gpu"], handleSIGTERM: false, handleSIGINT: false });
      crashed = false;
      await host?.stop();
      rmSync(`${R}tmp/${tag}`, { recursive: true, force: true });
      host = await startHost(tag);
      root = `${host.tmp}/wiki-${++hostN}`;
      await writeFixture(root, extra);
      await host.invoke("open_desktop_path", { path: root });
      problems.length = 0; commands.length = 0;
      await openPage();
    },
    /** Waits until the syncer has written everything. */
    async settle(ms = 250) {
      await page.waitForTimeout(ms);
      for (let i = 0; i < 100; i++) {
        const busy = await frame().evaluate(() => $tw.syncer.numTasksInProgress > 0 || $tw.syncer.isDirty()).catch(() => true);
        if (!busy) return true;
        if (i % 10 === 9) await frame().evaluate(() => $tw.syncer.processTaskQueue()).catch(() => {});
        await page.waitForTimeout(150);
      }
      return false;
    },
    async reload() { await page.reload({ timeout: 45000, waitUntil: "domcontentloaded" }); await ready(); },
    async close() { await browser?.close().catch(() => {}); await host?.stop(); rmSync(`${R}tmp/${tag}`, { recursive: true, force: true }); },
  };
  return bed;
};
