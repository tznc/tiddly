// @vitest-environment node
import { createRequire } from "node:module";
import path from "node:path";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");
const { document } = new JSDOM("", { url: "http://localhost" }).window as { document: Document };

type Widget = { render(parent: Node, next: null): void; refresh(changes: object): boolean };
type Tw = {
  boot: { argv: string[]; boot(callback: () => void): void };
  preloadTiddlers: object[];
  wiki: {
    addTiddler(fields: object): void;
    addEventListener(type: string, listener: (changes: object) => void): void;
    parseText(type: string, text: string): object;
    makeWidget(tree: object, options: object): Widget;
  };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

/** The note toolbar's state chip, rendered by the real button and action widgets. */
describe("state chip focus", () => {
  let tw: Tw;
  beforeAll(async () => {
    tw = require("tiddlywiki").TiddlyWiki() as Tw;
    tw.preloadTiddlers = [
      {
        title: "$:/plugins/tiddly-app-org/org.js",
        type: "application/javascript",
        "module-type": "widget",
        text: buildSync({
          entryPoints: [path.join(__dirname, "index.ts")],
          bundle: true,
          format: "cjs",
          platform: "browser",
          write: false,
          external: ["$:/core/modules/widgets/widget.js"],
        }).outputFiles[0].text,
      },
    ];
    tw.boot.argv = ["--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
  });
  beforeEach(() => document.body.replaceChildren());

  const open = async (todo: string) => {
    tw.wiki.addTiddler({ title: "Task", todo });
    await settle();
    const bar = document.body.appendChild(document.createElement("span"));
    bar.className = "tc-tiddler-controls";
    const file = path.join(__dirname, "../../template/tiddlers/$__plugins_tiddly-org_ui_ButtonTodo.tid");
    const text = readFileSync(file, "utf8").split(/\n\n([\s\S]*)/)[1];
    const widget = tw.wiki.makeWidget(tw.wiki.parseText("text/vnd.tiddlywiki", text), {
      document,
      variables: { currentTiddler: "Task" },
    });
    widget.render(bar, null);
    tw.wiki.addEventListener("change", (changes) => widget.refresh(changes));
    const more = bar.appendChild(document.createElement("button"));
    more.className = "tc-btn-%24%3A%2Fcore%2Fui%2FButtons%2Fmore-tiddler-actions";
    return { chip: () => bar.querySelector<HTMLButtonElement>('[aria-label="Cycle task state"]'), more };
  };

  it("stays on the chip while the note has a state", async () => {
    const { chip } = await open("TODO");
    chip()!.focus();
    chip()!.click();
    await settle();
    expect(chip()!.textContent).toBe("NEXT");
    expect(document.activeElement).toBe(chip());
  });

  it("moves to the More button when the last state removes the chips", async () => {
    const { chip, more } = await open("CANCELLED");
    chip()!.focus();
    chip()!.click();
    await settle();
    expect(chip()?.classList.contains("tiddly-org-chip")).toBeFalsy();
    expect(document.activeElement).toBe(more);
  });

  it("leaves focus alone when the chip did not have it", async () => {
    const { chip } = await open("CANCELLED");
    chip()!.click();
    await settle();
    expect(document.activeElement).toBe(document.body);
  });
});
