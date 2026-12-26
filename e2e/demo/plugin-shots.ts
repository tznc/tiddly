// Takes the home page's plugin screenshots (`npm run plugin-shots`; needs
// xvfb-run, ffmpeg and xdotool): the real app (`npm run build:app`) on a seeded
// wiki, one picture of each built-in plugin in light and in dark. Writes
// web/static/img/plugins/<slug>-<theme>.webp. `SHOTS_ONLY=slug,slug` takes only those.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect as baseExpect } from "@playwright/test";
import { capture } from "../capture.ts";
import { button, type Surface, wiki } from "../dom.ts";
import { wikiReady } from "../flows.ts";
import { type App, launch, type Running, stop } from "../harness.ts";
import { openWikiFromMenu } from "../native.ts";
import { textPdf } from "../pdf-fixture.ts";
import { BIB, WEB_PAGE, writePluginNotes } from "./plugin-notes.ts";
import { ASK } from "./fake-agent.ts";
import { seed } from "./seed.ts";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "../../web/static/img/plugins");
const only = process.env.SHOTS_ONLY?.split(",");
const expect = baseExpect.configure({ timeout: 20_000 });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const xdo = (...args: string[]) => execFileSync("xdotool", args, { encoding: "utf8" }).trim();
const frame = (title: string) => `.tc-tiddler-frame[data-tiddler-title="${title}"]`;

/** Shows just `titles` in the story river. */
async function open(ui: Surface, ...titles: string[]): Promise<void> {
  await ui.eval("if (doc.activeElement) doc.activeElement.blur(); return null;");
  await ui.eval(`win.$tw.wiki.addTiddler({ title: '$:/StoryList', list: ${JSON.stringify(titles)} }); return null;`);
  for (const title of titles) await expect.poll(() => ui.count({ css: frame(title) }), title).toBe(1);
}
const view = (slug: string, name: string) => (ui: Surface) => open(ui, `$:/plugins/${slug}/ui/${name}View`);
const note = (title: string) => (ui: Surface) => open(ui, title);
const menu = async (ui: Surface, title: string, item: string) => {
  await open(ui, title);
  await ui.click({ css: `${frame(title)} button[title="More actions"]` });
  await ui.click({ css: `${frame(title)} button[title="${item}"], ${frame(title)} [role=menuitem]`, name: item });
};
const calendarTab = async (ui: Surface, tab: string) => {
  await view("tiddly-calendar", "Calendar")(ui);
  await ui.click({ css: '[data-tiddly-part="calendar:tabs"] button', text: tab });
};

/** How to put each plugin on screen. */
const SHOTS: Record<string, (ui: Surface) => Promise<void>> = {
  "tiddly-dashboard": view("tiddly-home", "Home"),
  "tiddly-editor": note("Le Guin's worlds"),
  "tiddly-all": view("tiddly-all", "All"),
  "tiddly-board": note("Book club"),
  "tiddly-browser": async (ui) => {
    await open(ui, "Words without owners");
    await ui.click({ css: 'a[href*=":~:text="]' });
    await expect.poll(() => ui.count({ css: '[aria-label="Web address"]' })).toBe(1);
    await ui.eval(`doc.querySelector('a[href*=":~:text="]').scrollIntoView({ block: "center" }); return null;`);
    await sleep(3000); // the page is not in the app's document, so nothing there says that it is painted
  },
  "tiddly-bullets": note("Talk plan"),
  "tiddly-canvas": async (ui) => {
    await open(ui, "Le Guin", "Talk map");
    await ui.click(button("Show canvas"));
  },
  "tiddly-calendar": view("tiddly-calendar", "Calendar"),
  "tiddly-cite": note("Spacing effect"),
  "tiddly-excalidraw": note("From notes to talk"),
  "tiddly-cmdk": async (ui) => {
    await open(ui, "Reading list");
    await ui.click(button("Open command menu"));
    await expect.poll(() => ui.count({ role: "dialog" })).toBe(1);
    await ui.fill({ css: "[role=dialog] input" }, "glossary");
  },
  "tiddly-docs": (ui) => menu(ui, "Talk handout", "Preview"),
  "tiddly-graph": view("tiddly-graph", "Graph"),
  "tiddly-history": async (ui) => {
    const title = "Trip notes";
    for (const text of ["Book the tram tour.", "Booked the tram tour.", "Booked the tram tour for Friday."])
      await ui.eval(
        `return win.__TW_TAURI_BRIDGE__.tw_put_tiddler("${title}", { title: "${title}", type: "text/x-markdown", tag: "archive", text: "## Lisbon\\n\\n${text}" }).then(function () { return null; });`,
      );
    await menu(ui, title, "Version history");
    await ui.click({ role: "button", name: "Changes" });
  },
  "tiddly-inbox": view("tiddly-inbox", "Inbox"),
  "tiddly-journal": view("tiddly-journal", "Journal"),
  "tiddly-org": (ui) => calendarTab(ui, "Agenda"),
  "tiddly-pdf": async (ui) => {
    await open(ui, "Library map.pdf");
    await sleep(3000); // pdf.js paints the page after the viewer mounts
  },
  "tiddly-reminders": (ui) => calendarTab(ui, "Reminders"),
  "tiddly-srs": async (ui) => {
    await ui.click(button("Review view"));
    await ui.click(button(/Show answer/));
  },
  "tiddly-tag-editor": async (ui) => {
    await open(ui, "Sort the reading list");
    await ui.click({
      css: `${frame("Sort the reading list")} [role=combobox], ${frame("Sort the reading list")} button`,
      text: /books/,
    });
    await ui.fill({ css: "input[placeholder^='Search tags']" }, "bo");
  },
  "tiddly-trash": async (ui) => {
    for (const title of ["Old packing list", "Draft invitation"]) await menu(ui, title, "Move to trash");
    await view("tiddly-trash", "Trash")(ui);
  },
  "tiddly-tree": note("Talk outline"),
  // The kit's components, mounted in a note the way a plugin's widget mounts them.
  "tiddly-ui": async (ui) => {
    await open(ui, "New reading group");
    await ui.eval(`
      var kit = win.$tw.modules.execute("$:/plugins/tiddly-ui/kit.js"), h = kit.h;
      var node = doc.createElement("div");
      doc.querySelector('${frame("New reading group")} .tc-tiddler-body').replaceChildren(node);
      kit.mount(node, h("div", { className: "flex max-w-[480px] flex-col gap-4" },
        h("div", { className: "flex gap-2" }, h(kit.Badge, null, "Books"), h(kit.Badge, { variant: "secondary" }, "Weekly")),
        h(kit.Field, null, h(kit.FieldLabel, null, "Group name"), h(kit.Input, { defaultValue: "Thursday readers" })),
        h(kit.Field, null, h(kit.FieldLabel, null, "First book"),
          h(kit.NativeSelect, null, h(kit.NativeSelectOption, null, "The Dispossessed"))),
        h(kit.Field, null, h(kit.FieldLabel, null, "Welcome note"), h(kit.Textarea, { defaultValue: "Bring one passage to read aloud." })),
        h(kit.Progress, { value: 60 }),
        h("div", { className: "flex gap-2" }, h(kit.Button, null, "Create group"), h(kit.Button, { variant: "outline" }, "Cancel"))));
      return null;`);
  },
  "tiddly-workflows": view("tiddly-workflows", "Workflows"),
  "tiddly-workshop": async (ui) => {
    await view("tiddly-workshop", "Workshop")(ui);
    await ui.fill({ css: "#workshop-new" }, "Reading list");
    await ui.click(button("Create plugin"));
    await expect.poll(() => ui.count({ text: "Starting the preview…" })).toBe(0);
    await sleep(3000);
  },
  "tiddly-zettelkasten": view("tiddly-zettelkasten", "Zettelkasten"),
  // Last: the scripted agent writes a note into the wiki.
  "tiddly-ai": async (ui) => {
    await open(ui, "Reading list");
    await ui.click({ css: "button[aria-expanded=false]", text: "AI Agents" });
    const chat = "[role=group][aria-label=Orchestrator]";
    await ui.fill({ css: `${chat} textarea` }, ASK);
    await ui.click(button("Send", { in: chat }));
    await expect.poll(() => ui.text({ css: chat }), { timeout: 60_000 }).toContain("three follow-ups");
    await open(ui, "Week 50");
  },
};

/** The web page is a view of its own over the app's, so only the screen shows both. */
async function captureScreen(running: Running, win: string, png: string): Promise<void> {
  const place = xdo("getwindowgeometry", "--shell", win);
  const [x, y, width, height] = ["X", "Y", "WIDTH", "HEIGHT"].map((key) =>
    Number(place.match(new RegExp(`^${key}=(\\d+)`, "m"))?.[1]),
  ) as [number, number, number, number];
  const page = await running.page.evaluate<number>("window.innerHeight * window.devicePixelRatio");
  execFileSync("import", ["-window", "root", "-crop", `${width}x${page}+${x}+${y + height - page}`, "+repage", png]);
}

/** Closes what a shot left open over the page. */
async function reset(ui: Surface): Promise<void> {
  await ui.press("Escape");
  await ui.eval(`doc.querySelector('button[aria-label="Close canvas"]')?.click();
    doc.querySelector('button[aria-label="Close web browser"]')?.click(); return null;`);
  await expect.poll(() => ui.count({ role: "dialog" })).toBe(0);
}

mkdirSync(outDir, { recursive: true });
process.env.GDK_SCALE = "2";
// The app runs `claude` from PATH: the scripted agent goes first.
process.env.PATH = `${join(import.meta.dirname, "bin")}:${process.env.PATH}`;
// Every plain http address leads here, so the web page has an address without a network.
const site = createServer((_, response) =>
  response.setHeader("content-type", "text/html; charset=utf-8").end(WEB_PAGE.html),
);
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
process.env.http_proxy = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
let running: Running | undefined;
const failed: string[] = [];
try {
  running = await launch("plugin-shots");
  const pid = running.proc.pid as number;
  const dir = join(running.root, "Field notes");
  seed(dir);
  writePluginNotes(dir);
  writeFileSync(join(dir, "tiddlers", "Library map.pdf"), textPdf(2));
  writeFileSync(
    join(dir, "tiddlers", "Library map.pdf.meta"),
    "title: Library map.pdf\ntype: application/pdf\ntag: archive\n",
  );
  writeFileSync(join(running.root, "library.bib"), BIB);
  await openWikiFromMenu(pid, dir);
  const app: App = { page: running.page, root: running.root, pid, folder: () => "", log: () => "" };
  await wikiReady(app, dir);
  const win = xdo("search", "--onlyvisible", "--pid", String(pid), "--name", "^tiddly$").split("\n")[0] ?? "";
  xdo("windowsize", "--sync", win, "2100", "1320");
  const ui = wiki(running.page);
  await ui.eval(
    `win.__TW_TAURI_BRIDGE__.cite_add_source(${JSON.stringify(join(running.root, "library.bib"))}); return null;`,
  );
  // A window this narrow hides the details panel itself once it has laid out again.
  await sleep(1000);
  if (await ui.count(button("Details panel"))) await ui.click(button("Details panel"));
  for (const [slug, show] of Object.entries(SHOTS)) {
    if (only && !only.includes(slug)) continue;
    try {
      await show(ui);
      for (const theme of ["light", "dark"]) {
        await ui.eval(`doc.querySelector('button[aria-label="Switch to ${theme}"]')?.click(); return null;`);
        // Clicks scroll their target to the middle of the window, and leave a focus ring on it.
        await ui.eval(`
          var el = doc.activeElement; if (el && el.tagName !== "INPUT") el.blur();
          [doc.scrollingElement].concat(Array.from(doc.querySelectorAll("body, body *"))).forEach(function (e) {
            if (e.scrollLeft) e.scrollLeft = 0;
          });
          return null;`);
        await sleep(1200);
        const png = await capture(running.page, `${slug}-${theme}`, [`${slug} in ${theme}`]);
        if (slug === "tiddly-browser") await captureScreen(running, win, png);
        const webp = join(outDir, `${slug}-${theme}.webp`);
        execFileSync("ffmpeg", ["-v", "error", "-y", "-i", png, "-vf", "scale=1400:-1", "-quality", "82", webp]);
      }
      console.log(`[shots] ${slug}`);
    } catch (error) {
      failed.push(slug);
      console.error(`[shots] ${slug} failed:`, error);
    }
    await reset(ui);
  }
} finally {
  await stop(running);
}
process.exit(failed.length > 0 ? 1 : 0);
