// @vitest-environment jsdom
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);

type Widget = { render(parent: Node, next: null): void };
type Tw = {
  browser: unknown;
  platform: { isMac: boolean };
  boot: { argv: string[]; boot(callback: () => void): void };
  hooks: { invokeHook(name: string, value: object): unknown };
  modules: { execute(title: string): { widget: { prototype: { widgetClasses?: Record<string, unknown> } } } };
  wiki: {
    addTiddler(fields: object): void;
    parseText(type: string, text: string): object;
    makeWidget(tree: object, options: object): Widget;
  };
};

/** Runs the built widget in real TiddlyWiki. It uses esbuild's command, whose JavaScript API does not load in jsdom. */
describe("Org source editor focus", () => {
  let tw: Tw;
  beforeAll(async () => {
    vi.stubGlobal("window", undefined);
    tw = require("tiddlywiki").TiddlyWiki() as Tw;
    tw.boot.argv = ["--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    vi.unstubAllGlobals();
    tw.browser = {};
    const load = (id: string) => (id.startsWith("$:/") ? tw.modules.execute(id) : require(id));
    const exports: Record<string, unknown> = {};
    const bundle = execFileSync("node_modules/.bin/esbuild", [
      "src/wiki/plugins/tiddly-org/org-editor.ts",
      "--bundle",
      "--format=cjs",
      "--external:$:/core/modules/widgets/widget.js",
    ]).toString();
    new Function("require", "exports", "$tw", bundle)(load, exports, tw);
    const draw = () => tw.wiki.makeWidget(tw.wiki.parseText("text/vnd.tiddlywiki", ""), { document });
    draw().render(document.createElement("div"), null);
    const classes = load("$:/core/modules/widgets/widget.js").widget.prototype.widgetClasses!;
    classes["org-source-editor"] = exports["org-source-editor"];
    for (const title of ["Plan", "Notes"]) {
      tw.wiki.addTiddler({
        title: `Draft of '${title}'`,
        "draft.of": title,
        type: "text/x-org",
        text: "* A\nlast line",
      });
    }
  });
  afterEach(() => document.body.replaceChildren());

  const askToEdit = (title: string) => tw.hooks.invokeHook("th-editing-tiddler", { tiddlerTitle: title });

  const open = async (title: string) => {
    const host = document.body.appendChild(document.createElement("div"));
    const tree = tw.wiki.parseText("text/vnd.tiddlywiki", `<$org-source-editor tiddler="Draft of '${title}'"/>`);
    tw.wiki.makeWidget(tree, { document }).render(host, null);
    await Promise.resolve();
    return host.querySelector<HTMLElement>(".cm-content")!;
  };

  it("opens with the caret at the end of the source, under the name Org source", async () => {
    askToEdit("Plan");
    const source = await open("Plan");
    expect(document.activeElement).toBe(source);
    expect(source.getAttribute("aria-label")).toBe("Org source");
    expect(source.lastElementChild!.contains(document.getSelection()!.anchorNode)).toBe(true);
  });

  it("names its outline keys below the source, as the computer's keyboard does", async () => {
    const keys = async () => (await open("Plan")).closest(".tiddly-org-source")!.lastElementChild!.textContent;
    tw.platform = { isMac: true };
    expect(await keys()).toBe("Tab folds a heading · ⌥↑↓ moves it · ⌥←→ changes its level");
    tw.platform = { isMac: false };
    expect(await keys()).toBe("Tab folds a heading · Alt+↑↓ moves it · Alt+←→ changes its level");
  });

  it("does not take the focus for a draft nobody asked for, such as a restored or new one", async () => {
    await open("Plan");
    await open("Notes");
    expect(document.activeElement).toBe(document.body);
  });

  it("does not take the focus again when it is drawn again", async () => {
    askToEdit("Plan");
    (await open("Plan")).blur();
    await open("Plan");
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves the focus in a field that the user types in", async () => {
    const search = document.body.appendChild(document.createElement("input"));
    search.focus();
    askToEdit("Plan");
    await open("Plan");
    expect(document.activeElement).toBe(search);
  });
});
