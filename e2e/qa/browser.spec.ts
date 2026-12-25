import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { button, shell, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";
import { captureScreen, sideBySide } from "../screen.ts";

const app = useApp("browser");
let server: Server;
let page = "";

const LINES = [
  "Otters hold hands while they sleep, so that they do not drift apart.",
  "A group of resting otters is called a raft. The largest raft had a thousand of them.",
  "They keep a favourite stone in a pouch of loose skin under the arm.",
];
const HTML_AT_FIXED_PLACES = `<!doctype html><title>Sea otters</title><style>
  body{margin:0;font:16px/24px sans-serif;background:#eff6ff;color:#1e293b;height:2000px}
  h1,p,a{position:absolute;left:56px;margin:0;width:300px} h1{top:20px}
  p:nth-of-type(1){top:70px} p:nth-of-type(2){top:160px} p:nth-of-type(3){top:250px} a{top:350px}
</style><h1>Sea otters</h1>${LINES.map((line) => `<p>${line}</p>`).join("")}
<a href="/otter.svg"><img src="/otter.svg" alt="An otter" width="120" height="80"></a>
<p id="bridge" style="top:480px"></p>
<script>document.getElementById("bridge").textContent = "Tauri here: " + typeof window.__TAURI_INTERNALS__</script>`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#0369a1"/><circle cx="60" cy="40" r="24" fill="#fcd34d"/></svg>`;

const ui = () => wiki(app.page);
const xdo = (...args: (string | number)[]) => execFileSync("xdotool", args.map(String), { encoding: "utf8" }).trim();
const status = () => ui().eval<string>("return doc.querySelector('.tiddly-browser [role=status]').textContent;");
const note = (title: string) => ui().eval<string>(`return win.$tw.wiki.getTiddlerText(${JSON.stringify(title)}, "");`);

async function toScreenPoint(x: number, y: number): Promise<[number, number]> {
  const box = await ui().eval<{ x: number; y: number }>(
    "const b = doc.querySelector('.tiddly-browser-page').getBoundingClientRect(); return { x: b.x, y: b.y };",
  );
  const [, height] = xdo("getwindowgeometry", "--shell", windowId()).match(/HEIGHT=(\d+)/) ?? [];
  const menuBar = Number(height) - (await app.page.evaluate<number>("window.innerHeight"));
  return [Math.round(box.x + x), Math.round(box.y + y + menuBar)];
}
const windowId = () => xdo("search", "--onlyvisible", "--name", "^tiddly$").split("\n")[0] ?? "";

async function drag(from: [number, number], to: [number, number]): Promise<void> {
  const [start, end] = [await toScreenPoint(...from), await toScreenPoint(...to)];
  xdo("mousemove", ...start, "sleep", 0.1, "mousedown", 1, "sleep", 0.1);
  for (const part of [0.3, 0.6, 1])
    xdo("mousemove", ...start.map((at, i) => Math.round(at + ((end[i] ?? at) - at) * part)), "sleep", 0.05);
  xdo("mouseup", 1);
}
const click = async (x: number, y: number) =>
  xdo("mousemove", ...(await toScreenPoint(x, y)), "sleep", 0.1, "click", 1);

async function resize(width: number, height: number): Promise<void> {
  xdo("windowsize", windowId(), width, height);
  await expect.poll(() => app.page.evaluate<number>("window.innerWidth")).toBe(width);
}

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const isPicture = request.url === "/otter.svg";
    response.setHeader("content-type", isPicture ? "image/svg+xml" : "text/html; charset=utf-8");
    response.end(isPicture ? SVG : HTML_AT_FIXED_PLACES);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  page = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  await openNewWiki(app, "browser");
  await sideBySide([app]);
});
test.afterAll(() => server.close());

test("opens a page from the sidebar, and quotes a selection into a new note", async () => {
  await ui().click(button("Web browser"));
  await ui().fill({ css: '[aria-label="Web address"]' }, page);
  await ui().eval("doc.activeElement.form.requestSubmit(); return null;");
  await expect.poll(status).toContain("Select text");
  await captureScreen("browser-01-open", ["A live page beside the note, without Tauri."], 1);

  await drag([57, 82], [250, 106]);
  await expect.poll(() => ui().count(button("Quote"))).toBe(1);
  await captureScreen("browser-02-selection", ["Selected text, with Quote and Link in the bar."], 1);
  await ui().eval(`const list = doc.querySelector('[aria-label="Add to note"]');
    list.value = ""; list.dispatchEvent(new win.Event("change", { bubbles: true })); return null;`);
  await ui().click(button("Quote"));
  await expect.poll(() => note("Sea otters")).toMatch(/^<<<\nOtters hold[^\n]*\n\n\[ext\[Sea otters, line 2\|/);
  await captureScreen("browser-03-quote", ["The quote in its note, and highlighted on the page."], 1);
});

test("numbers lines and links a range of them", async () => {
  await ui().click(button("Lines"));
  await captureScreen("browser-04-lines", ["A number beside each line of the page."], 1);
  await click(28, 168);
  await expect.poll(() => ui().count(button("Link"))).toBe(1);
  xdo("keydown", "shift");
  await click(28, 258);
  xdo("keyup", "shift");
  await expect.poll(() => ui().text({ css: ".tiddly-browser-bar" })).toContain("stone");
  await ui().click(button("Link"));
  await expect.poll(() => note("Sea otters")).toContain("[ext[Sea otters, lines 3–4|");
  await ui().click(button("Lines"));
});

test("adds a picture from the page", async () => {
  await ui().click(button("Image or link"));
  await click(100, 390);
  await expect.poll(() => ui().count(button("Add image"))).toBe(1);
  await ui().click(button("Add image"));
  await expect.poll(() => note("Sea otters")).toContain(`[img[An otter|${page}otter.svg]]`);
});

test("clips part of the page into an image", async () => {
  await ui().click(button("Clip"));
  await drag([50, 340], [260, 450]);
  await expect.poll(() => note("Sea otters")).toContain("[img[Sea otters clip.png]]");
  expect(await note("Sea otters clip.png")).toMatch(/^iVBOR/);
  await captureScreen("browser-05-clip", ["The clip in the note, with its link."], 1);
});

test("hides the page under a menu, and brings it back", async () => {
  await ui().click(button("New…"));
  await captureScreen("browser-06-menu", ["The menu is whole: no page covers it."], 1);
  xdo("key", "Escape");
});

test("goes from a reference back to its place", async () => {
  await ui().click(button("Close web browser"));
  await expect.poll(() => ui().count({ css: ".tiddly-browser" })).toBe(0);
  await captureScreen("browser-07-closed", ["The page is gone and the note is whole."], 1);
  await ui().click({ css: 'main a[href*="lines=2"]' });
  await expect.poll(() => ui().count({ css: ".tiddly-browser" })).toBe(1);
  await captureScreen("browser-08-reference", ["The page is back, with the quote in orange."], 1);
});

test("asks about a shared page, then saves it as a note", async () => {
  const link = `tiddly://share?${new URLSearchParams({ url: page, title: "Shared page", text: "Shared words" })}`;
  await app.page.evaluate(
    `window.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "deep-link://new-url", payload: [${JSON.stringify(link)}] }).then(() => null)`,
  );
  await expect.poll(() => shell(app.page).count({ css: "[role=alertdialog]" })).toBe(1);
  await captureScreen("browser-12-share", ["The dialog is whole: the page does not cover it."], 1);
  expect(await note("Shared page")).toBe("");
  await shell(app.page).click(button("Save as note"));
  await expect.poll(() => note("Shared page")).toContain(`[ext[Shared page|${page}]]`);
});

test("fits a tablet and a phone", async () => {
  await resize(1024, 1100);
  await captureScreen("browser-09-tablet", ["The page above the note."], 1, 1200);
  await app.page.evaluate("window.__TAURI_INTERNALS__.invoke('set_ui_zoom', { percent: 200 }).then(() => null)");
  await expect.poll(() => app.page.evaluate<number>("window.innerWidth")).toBe(512);
  await captureScreen("browser-10-phone-page", ["The page fills the screen, with a switch."], 1, 1200);
  await ui().click(button("Note"));
  await captureScreen("browser-11-phone-note", ["The note fills the screen."], 1, 1200);
});
