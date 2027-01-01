// @vitest-environment node
import { createRequire } from "node:module";
import path from "node:path";
import { buildSync } from "esbuild";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);

type Fields = Record<string, unknown>;
type Tw = {
  boot: { argv: string[]; boot(callback: () => void): void };
  fakeDocument: Document;
  preloadTiddlers: object[];
  rootWidget: unknown;
  notice: { action: { run(): void } };
  wiki: {
    addTiddler(fields: object): void;
    getTiddler(title: string): { fields: Fields };
    parseText(type: string, text: string): object;
    makeWidget(tree: object, options: object): Widget;
  };
};
type Widget = {
  render(parent: Node, next: null): void;
  invokeActions(from: unknown, event: object): void;
  invokeActionString(actions: string, from: null, event: null, variables: object): void;
};

const moduleTiddler = (file: string, title: string) => ({
  title,
  type: "application/javascript",
  "module-type": "widget",
  text: buildSync({
    entryPoints: [path.join(__dirname, file)],
    bundle: true,
    format: "cjs",
    platform: "browser",
    write: false,
    define: { "$tw.browser": "true" },
    banner: {
      js: "var window = { dispatchEvent(event) { $tw.notice = event; } }; var CustomEvent = function (_, init) { return init.detail; };",
    },
    external: ["$:/core/modules/widgets/widget.js"],
  }).outputFiles[0].text,
});

const inbox = moduleTiddler("index.ts", "$:/plugins/tiddly-app-inbox/inbox.js");
const org = moduleTiddler("../tiddly-org/index.ts", "$:/plugins/tiddly-app-org/org.js");

const markDone = async (note: Fields, { orgOn = true, undo = false } = {}) => {
  const tw = require("tiddlywiki").TiddlyWiki() as Tw;
  const pack = {
    title: "$:/plugins/tiddly-app-org",
    type: "application/json",
    "plugin-type": "plugin",
    text: JSON.stringify({ tiddlers: { [org.title]: org } }),
  };
  tw.preloadTiddlers = orgOn ? [inbox, pack] : [inbox];
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  tw.wiki.addTiddler({ title: "Task", ...note });
  const root = tw.wiki.makeWidget(tw.wiki.parseText("text/vnd.tiddlywiki", "<$action-markdone $tiddler='Task'/>"), {
    document: tw.fakeDocument,
  });
  tw.rootWidget = Object.assign(root, { dispatchEvent: () => {} });
  root.render(tw.fakeDocument.createElement("div"), null);
  root.invokeActions(root, {});
  if (undo) tw.notice.action.run();
  return tw.wiki.getTiddler("Task").fields;
};

/** The bundle gets a browser flag and a `window`, which TiddlyWiki's Node sandbox lacks. */
describe("Mark done on a task note", () => {
  it("closes the task and archives the note", async () => {
    const fields = await markDone({ todo: "NEXT", deadline: "2026-12-20" });
    expect(fields.todo).toBe("DONE");
    expect(fields.closed).toBeTruthy();
    expect(fields.tag).toBe("archive");
  });

  it("advances a repeating task and keeps the open one out of the archive", async () => {
    const fields = await markDone({ todo: "TODO", scheduled: "2026-12-20 +1w" });
    expect(fields).toMatchObject({ todo: "TODO", scheduled: "2026-12-27 +1w" });
    expect(fields.tag).toBeUndefined();
  });

  it("keeps a finished keyword, and only archives", async () => {
    const fields = await markDone({ todo: "DONE" });
    expect(fields).toMatchObject({ todo: "DONE", tag: "archive" });
    expect(fields.closed).toBeUndefined();
  });

  it.each([
    { todo: "NEXT", deadline: "2026-12-20", tag: "inbox" },
    { todo: "TODO", scheduled: "2026-12-20 +1w" },
  ])("puts the task back with Undo %#", async (note) => {
    const { modified: _modified, ...fields } = await markDone(note, { undo: true });
    expect(fields).toEqual({ title: "Task", ...note });
  });

  it("leaves the task fields alone while Org is off", async () => {
    const fields = await markDone({ todo: "NEXT" }, { orgOn: false });
    expect(fields).toMatchObject({ todo: "NEXT", tag: "archive" });
  });
});
