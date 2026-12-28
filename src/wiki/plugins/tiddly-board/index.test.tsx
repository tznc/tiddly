import { act, cleanup, screen, waitFor } from "@testing-library/react";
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
    renderText(outputType: string, textType: string, text: string, options?: object): string;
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

const bootWithBoards = async (boards: Record<string, string>) => {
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

  return { tw, newWidget };
};

const drawFirstBoard = async (boards: Record<string, string>) => {
  const { tw, newWidget } = await bootWithBoards(boards);
  const host = document.body.appendChild(document.createElement("div"));
  await act(async () => newWidget().render(host, null));
  return tw;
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

  it("writes a board as headings and lists when a note with it is rendered for preview or export", async () => {
    const { tw } = await bootWithBoards({ Sprint: "! To <do>\n* [[Buy & paint]] today\n\n! Done\n" });
    const html = tw.wiki.renderText("text/html", "text/vnd.tiddlywiki", "Before\n\n<$tiddly-board tiddler='Sprint'/>");
    const page = new DOMParser().parseFromString(html, "text/html");
    expect([...page.querySelectorAll("h3")].map((heading) => heading.textContent)).toEqual(["To <do>", "Done"]);
    expect([...page.querySelectorAll("li")].map((item) => item.textContent)).toEqual(["Buy & paint"]);
    expect(page.querySelector("button")).toBeNull();
  });

  it("writes no wrapper around the board, so Markdown exports get no stray block markers", async () => {
    const { tw } = await bootWithBoards({ Sprint: "! Todo\n* [[A]]\n\n! Done\n", Blank: "" });
    const render = (text: string) => tw.wiki.renderText("text/html", "text/vnd.tiddlywiki", `${text}\n`);
    expect(render("<$tiddly-board tiddler='Sprint'/>")).toBe("<h3>Todo</h3><ul><li>A</li></ul><h3>Done</h3>");
    expect(render("<$tiddly-board tiddler='Blank'/>")).toBe("");
    expect(render("<$tiddly-board tiddler='Gone'/>")).toBe("<p>There is no note called “Gone”.</p>");
    expect(render("* <$tiddly-board tiddler='Sprint'/> after")).not.toContain("<div");
  });

  it("says in an export why an embedded target is not a board", async () => {
    const { tw } = await bootWithBoards({ Sprint: "" });
    const html = tw.wiki.renderText("text/html", "text/vnd.tiddlywiki", "<$tiddly-board tiddler='Gone'/>");
    expect(html).toContain("There is no note called “Gone”.");
  });

  it("stops at the second of two boards that show each other", async () => {
    await drawFirstBoard({
      Plan: '<$tiddly-board tiddler="Ideas"/>',
      Ideas: '<$tiddly-board tiddler="Plan"/>',
    });
    expect(await screen.findByText("This board is already shown above.")).toBeTruthy();
    expect(drawn()).toBe(2);
  });

  it("keeps the text on a board up to date with the notes it shows", async () => {
    const intro = '{{Info}} <$button set="$:/state/more" setTo="yes">More</$button>';
    const more = '<$reveal state="$:/state/more" type="match" text="yes">Details</$reveal>';
    const tw = await drawFirstBoard({ Plan: `${intro}${more}\n\n! Todo\n{{Info}}\n` });
    expect(screen.queryByText("Details")).toBeNull();

    await act(async () => tw.wiki.addTiddler({ title: "Info", text: "Fresh news" }));
    await waitFor(() => expect(screen.getAllByText("Fresh news")).toHaveLength(2));

    await act(async () => screen.getByRole("button", { name: "More" }).click());
    expect(await screen.findByText("Details")).toBeTruthy();
  });
});
