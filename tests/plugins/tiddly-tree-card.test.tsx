import { act, cleanup, screen } from "@testing-library/react";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const CARD_TEMPLATE = "$:/plugins/tiddly-app-tree/ui/ViewTemplate/card";

type Widget = { render(parent: Element, next: null): void; destroy(): void };
type Tw = {
  browser?: boolean;
  boot: { argv: string[]; boot(done: () => void): void };
  modules: { execute(title: string): unknown };
  wiki: {
    addTiddler(fields: object): void;
    deserializeTiddlers(type: string, text: string): object[];
    parseText(type: string, text: string): unknown;
    makeWidget(parser: unknown, options: object): Widget;
    renderText(out: string, type: string, text: string, options: object): string;
  };
};

let tw: Tw;
let menu: Widget | undefined;
const file = `src/wiki/template/tiddlers/${CARD_TEMPLATE.replace("$:/", "$__").replace("tiddly-app-", "tiddly-").replaceAll("/", "_")}.tid`;
const template = existsSync(file) ? readFileSync(file, "utf8") : "";

beforeAll(async () => {
  vi.stubGlobal("window", undefined);
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  vi.unstubAllGlobals();
  for (const fields of tw.wiki.deserializeTiddlers(".tid", template)) tw.wiki.addTiddler(fields);
  for (const fields of [
    { title: "Thesis", tags: "$:/tags/TreeRoot" },
    { title: "Plain note" },
    {
      title: "Chapter card",
      "tree-root": "Thesis",
      "tree-parent": "Thesis",
      text: "Words of the card",
    },
    { title: "Stray card", "tree-root": "Gone", "tree-parent": "Gone" },
  ])
    tw.wiki.addTiddler(fields);
});

afterAll(() => {
  act(() => menu?.destroy());
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("a tree card outside its board", () => {
  const opened = (title: string) => {
    const host = document.createElement("div");
    host.innerHTML = tw.wiki.renderText(
      "text/html",
      "text/vnd.tiddlywiki",
      `<$transclude $tiddler="${CARD_TEMPLATE}" $mode="block"/>`,
      {
        variables: { currentTiddler: title },
      },
    );
    return host;
  };

  it("links to its tree when opened as a note", () => {
    expect(template).toContain("tags: $:/tags/ViewTemplate\n");
    const card = opened("Chapter card");
    expect(card.textContent).toBe("Card in Thesis");
    expect(card.querySelector("a")?.getAttribute("href")).toBe("#Thesis");
    expect(opened("Plain note").textContent).toBe("");
    expect(opened("Stray card").textContent).toBe("");
  });

  it("says which tree it is in on its search row", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Element.prototype.scrollIntoView = () => {};
    const code = execFileSync("node_modules/.bin/esbuild", [
      "src/wiki/plugins/tiddly-cmdk/index.tsx",
      "--bundle",
      "--format=cjs",
      "--jsx=automatic",
      "--external:react",
      "--external:react-dom",
      "--external:$:/core/modules/widgets/widget.js",
    ]).toString();
    const load = (id: string) => (id.startsWith("$:/") ? tw.modules.execute(id) : require(id));
    const exports: Record<string, unknown> = {};
    tw.browser = true;
    new Function("require", "exports", "$tw", code)(load, exports, tw);
    const core = load("$:/core/modules/widgets/widget.js") as {
      widget: { prototype: { widgetClasses?: Record<string, unknown> } };
    };
    const newWidget = () =>
      tw.wiki.makeWidget(tw.wiki.parseText("text/vnd.tiddlywiki", "<$tiddly-cmdk/>"), { document });
    newWidget().render(document.createElement("div"), null);
    core.widget.prototype.widgetClasses!["tiddly-cmdk"] = exports["tiddly-cmdk"];

    menu = newWidget();
    await act(async () => menu?.render(document.body.appendChild(document.createElement("div")), null));
    await act(async () => {
      window.dispatchEvent(new Event("tiddly-ui-cmdk-open"));
    });

    const row = (title: string) => screen.getByRole("option", { name: new RegExp(`^${title}`) }).textContent;
    expect(row("Chapter card")).toBe("Chapter cardin Thesis · Words of the card");
    expect(row("Plain note")).toBe("Plain note");
    expect(row("Stray card")).toBe("Stray card");
  });
});
