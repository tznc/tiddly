// Chaos driver for tiddly-excalidraw. open() -> d. mode 'app' = real React shell + real Rust (N-API); 'bare' = built wiki only.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, "src");
const require = createRequire(join(SRC, "package.json"));
const { chromium } = require("playwright-core");
const TMP = join(HERE, "tmp");
mkdirSync(TMP, { recursive: true });
mkdirSync(join(HERE, "shots"), { recursive: true });
export const TYPE = "application/vnd.excalidraw+json";
export const emptyScene = JSON.stringify({ type: "excalidraw", version: 2, elements: [], appState: {}, files: {} });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const serve = (root) =>
  new Promise((resolve) => {
    const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".woff2": "font/woff2" };
    const s = createServer((q, a) => {
      if (q.url === "/favicon.ico") return a.writeHead(204).end();
      let p = decodeURIComponent(new URL(q.url, "http://x").pathname);
      if (p === "/") p = "/index.html";
      try {
        const body = readFileSync(join(root, p));
        a.setHeader("content-type", types[extname(p)] ?? "application/octet-stream");
        a.end(body);
      } catch {
        a.statusCode = 404;
        a.end();
      }
    }).listen(0, "127.0.0.1", () => resolve(s));
  });

let native;
const rust = () => {
  if (!native) {
    console.log = ((log) => (...a) => String(a[0]).startsWith("[tiddly]") || log(...a))(console.log);
    const own = mkdtempSync(join(TMP, "rust-"));
    process.env.TMPDIR = own; // app data (tiddly.db) goes here
    process.on("exit", () => rmSync(own, { recursive: true, force: true }));
    native = require("/home/user/tiddly/src-tauri/target/index.cjs");
  }
  return native;
};

// Stands in for Tauri IPC in the top frame only, as in the real app.
const INTERNALS = () => {
  if (window !== window.top) return;
  const cbs = new Map();
  const listeners = [];
  let next = 1;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: (fn) => (cbs.set(next, fn), next++),
    unregisterCallback: (id) => cbs.delete(id),
    convertFileSrc: (p) => p,
    invoke: async (cmd, args) => {
      if (cmd === "plugin:event|listen") return listeners.push({ event: args.event, id: args.handler }), args.handler;
      if (cmd.startsWith("plugin:event|")) return null;
      const r = await window.__chaosInvoke(cmd, args ?? {});
      if (r.ok) return r.value;
      throw r.error;
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__chaosEmit = (event, payload) => {
    for (const l of listeners) if (l.event === event) cbs.get(l.id)?.({ event, id: l.id, payload });
  };
};

export async function open({ mode = "bare", dark = false, width = 1200, height = 800, touch = false, wikiDir } = {}) {
  const server = await serve(join(SRC, mode === "app" ? "dist" : "public/wiki"));
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? "dark" : "light", hasTouch: touch, isMobile: touch, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const d = { mode, browser, context, page, errors: [], handlers: { "plugin:deep-link|get_current": () => null }, calls: [], wikiDir: null };
  page.on("pageerror", (e) => d.errors.push({ kind: "pageerror", text: e.stack || e.message }));
  page.on("console", (m) => m.type() === "error" && !m.text().includes("unload is not allowed") && d.errors.push({ kind: "console", text: m.text() }));
  await context.addInitScript(() =>
    window.addEventListener("unhandledrejection", (e) => console.error("UNHANDLED REJECTION", String(e.reason?.stack || e.reason))),
  );
  if (mode === "app") {
    const n = rust();
    d.rust = n;
    d.wikiDir = wikiDir ?? mkdtempSync(join(TMP, "wiki-"));
    await page.exposeFunction("__chaosInvoke", async (cmd, args) => {
      d.calls.push(cmd);
      try {
        const value = d.handlers[cmd] ? await d.handlers[cmd](args) : await n.invoke(cmd, args);
        return { ok: true, value: value ?? null };
      } catch (e) {
        if (!String(e?.message ?? e).startsWith("Tiddler not found")) d.errors.push({ kind: "invoke", text: `${cmd}: ${e?.message ?? e}` });
        return { ok: false, error: String(e?.message ?? e) };
      }
    });
    await context.addInitScript(INTERNALS);
    await n.invoke("open_desktop_path", { path: d.wikiDir, windowLabel: "main" });
  }
  const url = `http://127.0.0.1:${server.address().port}/index.html`;

  const ready = async () => {
    if (mode === "app") {
      await page.evaluate((s) => window.__chaosEmit("app-state-changed", s), d.rust.getAppState());
      for (let i = 0; i < 300; i++) {
        d.w = page.frames().find((f) => f.url().includes("/wiki/index.html"));
        if (d.w && (await d.w.evaluate(() => !!window.$tw?.wiki?.getTiddlerText("GettingStarted") && !!document.querySelector(".tc-story-river")).catch(() => false))) return;
        await sleep(100);
      }
      throw new Error("wiki iframe did not boot: " + JSON.stringify(d.errors));
    }
    d.w = page.mainFrame();
    await page.waitForFunction(() => window.$tw?.wiki && document.querySelector(".tc-story-river"), null, { timeout: 30000 });
  };
  await page.goto(url);
  await ready();

  d.reload = async () => {
    await page.reload();
    await ready();
    await sleep(500);
  };
  d.add = (fields) => d.w.evaluate((f) => $tw.wiki.addTiddler(new $tw.Tiddler($tw.wiki.getTiddler(f.title), f)), fields);
  d.get = (title) => d.w.evaluate((t) => { const x = $tw.wiki.getTiddler(t); return x ? x.getFieldStrings() : null; }, title);
  d.elements = async (title) => {
    try {
      return JSON.parse((await d.get(title))?.text).elements.filter((e) => !e.isDeleted);
    } catch {
      return [];
    }
  };
  d.openNote = async (title) => {
    await d.add({ title: "$:/StoryList", list: title.includes(" ") ? `[[${title}]]` : title });
    await d.note(title).waitFor();
  };
  d.note = (title) => d.w.locator(`.tc-tiddler-frame[data-tiddler-title=${JSON.stringify(title)}]`);
  // Types nothing: puts the caret at the end of the note and clicks the toolbar's Drawing button. Returns the new title.
  d.insertDrawing = async (title) => {
    const list = () => d.w.evaluate((t) => $tw.wiki.filterTiddlers(`[type[${t}]]`), TYPE);
    const before = await list();
    const n = d.note(title);
    await n.locator(".ProseMirror > *").last().click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await n.locator('button[aria-label="Drawing"]').click();
    for (let i = 0; i < 100; i++) {
      const added = (await list()).filter((t) => !before.includes(t));
      if (added.length) return added[0];
      await sleep(100);
    }
    throw new Error("no drawing tiddler appeared");
  };
  d.overlay = () => d.w.locator(".tiddly-excalidraw-overlay");
  d.edit = async (title) => {
    const n = title ? d.note(title) : d.w.locator("body");
    await n.locator(".tiddly-excalidraw-empty, .tiddly-excalidraw-edit").first().click();
    await d.overlay().locator(".tiddly-excalidraw-done").waitFor({ state: "attached" });
    await d.overlay().locator(".excalidraw canvas").first().waitFor();
    await sleep(1200);
  };
  d.draw = async (shape = "rectangle", x = 300, y = 300, w = 150, h = 100, text = "hi") => {
    const b = await d.overlay().locator(".excalidraw canvas").first().boundingBox();
    // Clicks the toolbar, which also gives the editor keyboard focus (a bare key press right after open may do nothing).
    await d.overlay().locator(`label:has([data-testid="toolbar-${shape}"])`).click();
    await page.mouse.move(b.x + x, b.y + y);
    if (shape === "text") {
      await page.mouse.down();
      await page.mouse.up();
      await sleep(200);
      await page.keyboard.type(text);
      return page.keyboard.press("Escape");
    }
    await page.mouse.down();
    await page.mouse.move(b.x + x + w, b.y + y + h, { steps: 8 });
    await page.mouse.up();
  };
  d.done = async () => {
    await d.overlay().locator(".tiddly-excalidraw-done").click();
    await d.overlay().waitFor({ state: "detached" });
  };
  // Every file under <wiki>/tiddlers. A drawing is <name>.excalidraw (plus a .meta), a note <name>.tid.
  d.disk = (needle = "") => {
    const dir = join(d.wikiDir, "tiddlers");
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile() && f.name.includes(needle))
      .map((f) => ({ file: f.name, text: readFileSync(join(f.parentPath, f.name), "utf8") }));
  };
  // Waits until the tiddler holds >= count live elements; in app mode also until <title>.excalidraw on disk does and the syncer is idle.
  d.waitSave = async (title, count = 1, timeout = 10000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const mem = (await d.elements(title)).length >= count;
      if (mem && mode !== "app") return true;
      if (mem && (await d.w.evaluate(() => $tw.syncer.numTasksInProgress === 0 && !$tw.syncer.isDirty()))) {
        if (!count) return true;
        const hit = d.disk().find((f) => f.file === `${title}.excalidraw`);
        if (hit && JSON.parse(hit.text).elements.filter((e) => !e.isDeleted).length >= count) return true;
      }
      await sleep(200);
    }
    throw new Error(`no save of ${title} with ${count} elements in ${timeout}ms`);
  };
  d.synced = async () => {
    await sleep(500);
    if (mode === "app") await d.w.waitForFunction(() => $tw.syncer.numTasksInProgress === 0 && !$tw.syncer.isDirty());
  };
  d.shot = async (name) => {
    const path = join(HERE, "shots", `${name}.png`);
    await page.screenshot({ path });
    return path;
  };
  d.close = async () => {
    await browser.close();
    server.close();
    if (mode === "app" && !wikiDir) rmSync(d.wikiDir, { recursive: true, force: true });
  };
  return d;
}
