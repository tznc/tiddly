import { act, cleanup, screen } from "@testing-library/react";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BOARD_TAG } from "./board-core";

const require = createRequire(import.meta.url);

type Widget = { render(parent: Element, next: null): void };
type Tw = {
  browser?: boolean;
  boot: { argv: string[]; boot(done: () => void): void };
  modules: {
    execute(title: string): {
      widget: { prototype: { widgetClasses?: Record<string, unknown> } };
    };
  };
  wiki: {
    addTiddler(fields: object): void;
    parseText(type: string, text: string): unknown;
    makeWidget(parser: unknown, options: object): Widget;
  };
};

const bootTiddlyWiki = async () => {
  vi.stubGlobal("window", undefined);
  const tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  vi.unstubAllGlobals();
  return tw;
};

const buildWithEsbuildCommand = () =>
  execFileSync("node_modules/.bin/esbuild", [
    "src/wiki/plugins/tiddly-board/index.tsx",
    "--bundle",
    "--format=cjs",
    "--jsx=automatic",
    "--external:react",
    "--external:react-dom",
    "--external:$:/core/modules/widgets/widget.js",
  ]).toString();

const drawFirstBoard = async (boards: Record<string, string>) => {
  const tw = await bootTiddlyWiki();
  for (const [title, text] of Object.entries(boards)) tw.wiki.addTiddler({ title, tags: BOARD_TAG, text });
  const parser = tw.wiki.parseText("text/vnd.tiddlywiki", "<$tiddly-board/>");
  const variables = { currentTiddler: Object.keys(boards)[0] };
  const newWidget = () => tw.wiki.makeWidget(parser, { document, variables });

  const load = (id: string) => (id.startsWith("$:/") ? tw.modules.execute(id) : require(id));
  const exports: Record<string, unknown> = {};
  tw.browser = true;
  new Function("require", "exports", "$tw", buildWithEsbuildCommand())(load, exports, tw);

  const fillWidgetList = () => newWidget().render(document.createElement("div"), null);
  fillWidgetList();
  load("$:/core/modules/widgets/widget.js").widget.prototype.widgetClasses!["tiddly-board"] = exports["tiddly-board"];

  const host = document.body.appendChild(document.createElement("div"));
  await act(async () => newWidget().render(host, null));
};

const drawn = () => screen.queryAllByRole("button", { name: "Add column" }).length;

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** Runs the built widget in real TiddlyWiki. It uses esbuild's command, whose JavaScript API does not load in jsdom. */
describe("tiddly-board widget", () => {
  it("does not draw a board inside itself", async () => {
    await drawFirstBoard({ Plan: "<$tiddly-board/>\n\n! Todo\n" });
    expect(await screen.findByText("This board is already shown above.")).toBeTruthy();
    expect(drawn()).toBe(1);
  });

  it("stops at the second of two boards that show each other", async () => {
    await drawFirstBoard({
      Plan: '<$tiddly-board tiddler="Ideas"/>',
      Ideas: '<$tiddly-board tiddler="Plan"/>',
    });
    expect(await screen.findByText("This board is already shown above.")).toBeTruthy();
    expect(drawn()).toBe(2);
  });
});
