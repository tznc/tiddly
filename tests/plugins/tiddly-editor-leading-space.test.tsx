import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { SAVE_NOW_EVENT } from "../../src/wiki/plugins/lib/save-now";
import { TestWiki } from "../test-utils";

type Tw = {
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: { text: string } } | undefined;
  };
};
type Node = {
  isTextblock: boolean;
  textContent: string;
  type: { name: string };
  content: { size: number };
  textBetween(from: number, to: number, block?: string, leaf?: string): string;
};
type Live = HTMLElement & {
  editor: {
    state: {
      doc: {
        descendants(run: (node: Node, pos: number) => void): void;
        resolve(pos: number): { depth: number; node(depth: number): Node };
        check(): void;
      };
    };
    commands: { setTextSelection(at: number): boolean; focus(): boolean; undo(): boolean };
  };
};

function shown({ editor }: Live): string[] {
  const lines: string[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    const $pos = editor.state.doc.resolve(pos);
    let depth = "";
    for (let level = 1; level <= $pos.depth; level++) if ($pos.node(level).type.name.endsWith("Item")) depth += ">";
    for (const line of node.textBetween(0, node.content.size, undefined, "\n").split("\n")) lines.push(depth + line);
  });
  while (lines.at(-1) === "") lines.pop();
  return lines;
}

const types = { wikitext: undefined, Markdown: "text/x-markdown" } as const;
type Format = keyof typeof types;

let wiki: TestWiki | undefined;

afterEach(() => {
  wiki?.disposeWikiShellIframe();
  wiki = undefined;
});

async function open(format: Format, text: string) {
  render(<App />);
  wiki = new TestWiki();
  const { iframeBody, iframeWin, user } = await wiki.open();
  const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
  const type = types[format];
  const show = async (title: string, noteText: string) => {
    tw.wiki.addTiddler({ title, text: noteText, ...(type && { type }) });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: title });
    return waitFor(
      () => {
        const found = iframeBody.querySelector<Live>(`[data-tiddler-title="${title}"] .ProseMirror`);
        expect(found).toBeTruthy();
        return found!;
      },
      { timeout: 15000 },
    );
  };
  const element = await show("Host", text);
  const { editor } = element;
  const stored = () => tw.wiki.getTiddler("Host")!.fields.text;
  await user.click(element);
  editor.commands.focus();
  const place = async (words: string, end = false) => {
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === words) at = pos + 1 + (end ? node.content.size : 0);
    });
    expect(at).toBeGreaterThan(-1);
    editor.commands.setTextSelection(at);
  };
  const frame = iframeWin as Window & typeof globalThis;
  const saved = async () => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    frame.dispatchEvent(new frame.Event(SAVE_NOW_EVENT));
    editor.state.doc.check();
    return stored().trimEnd();
  };
  const reopened = async () => shown(await show("Again", stored()));
  return { user, element, editor, place, saved, reopened };
}

const cases = [
  ["wikitext", "bullet", "* x\n** y"],
  ["wikitext", "numbered", "# x\n## y"],
  ["wikitext", "task", "* [ ] x\n** [ ] y"],
  ["Markdown", "bullet", "- x\n  - y"],
  ["Markdown", "numbered", "1. x\n   1. y"],
  ["Markdown", "task", "- [ ] x\n  - [ ] y"],
] as const;

describe("A list item that starts with a space, above a nested list", () => {
  it.each(cases)("keeps the list below it nested in a %s %s list", async (format, _kind, note) => {
    const { user, element, editor, place, saved, reopened } = await open(format, note);
    await place("x");
    await user.keyboard(" ");
    await saved();
    const lines = shown(element);
    expect(lines.map((line) => line.replace(/> +/, ">"))).toEqual([">x", ">>y"]);
    expect((await reopened()).map((line) => line.replace(/> +/, ">"))).toEqual([">x", ">>y"]);

    editor.commands.undo();
    expect((await saved()).replace(/\n\n/g, "\n")).toBe(note);
  });

  it.each(["**x**", "~~x~~", "*x*"])("does so when the text is %s", async (word) => {
    const { user, place, saved, reopened } = await open("Markdown", `- ${word}\n  - y`);
    await place("x");
    await user.keyboard("  ");
    await saved();
    expect((await reopened()).map((line) => line.replace(/> +/, ">"))).toEqual([">x", ">>y"]);
  });

  it("does so before a non-breaking space", async () => {
    const { user, place, saved, reopened } = await open("Markdown", "- &nbsp;x\n  - y");
    await place("\u00a0x");
    await user.keyboard(" ");
    await saved();
    expect((await reopened()).map((line) => line.replace(/\s+/, ""))).toEqual([">x", ">>y"]);
  });

  it("keeps four spaces, which show on the page", async () => {
    const { user, element, place, saved, reopened } = await open("Markdown", "- x\n  - y");
    await place("x");
    await user.keyboard("    ");
    await saved();
    const spaces = (lines: string[]) => lines.map((line) => line.replaceAll("\u00a0", " "));
    expect(spaces(await reopened())).toEqual(spaces(shown(element)));
  });
});

describe("Spaces that are part of an item's text", () => {
  it.each([
    ["code", "` x`", { type: "code" }],
    ["a link", "[ x](https://example.org)", { type: "link", attrs: { href: "https://example.org" } }],
  ])("stay in %s that starts it", async (_name, expected, mark) => {
    const { element, editor, saved } = await open("Markdown", "- y\n  - z");
    const { commands } = editor as unknown as { commands: { insertContentAt(at: number, content: object): boolean } };
    commands.insertContentAt(3, { type: "text", text: " x", marks: [mark] });
    expect(await saved()).toBe(`- ${expected}y\n  - z`);
    expect(shown(element)[0]).toBe("> xy");
  });
});
