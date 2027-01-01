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
      if (at < 0 && node.isTextblock && node.textContent === words) at = pos + 1 + (end ? node.content.size : 0);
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

const marks = {
  bullet: ["* ", "** ", "*** "],
  numbered: ["# ", "## ", "### "],
  task: ["* [ ] ", "** [ ] ", "*** [ ] "],
  "task with numbers below": ["* [ ] ", "*# ", "*## "],
} as const;
const lines = (text: string) => text.replace(/\n\n/g, "\n");
const words = (all: string[]) => all.map((line) => line.replace(/^>+/, ""));

describe("Text that an edit puts after a nested list in an item", () => {
  it.each(Object.entries(marks))("keeps its place with Shift+Backspace in a %s list", async (_kind, [top, sub]) => {
    const note = `${top}a\n${sub}b\n${top}c\n${sub}d`;
    const { user, element, editor, place, saved, reopened } = await open("wikitext", note);
    expect(await saved()).toBe(note);

    await place("c");
    await user.keyboard("{Shift>}{Backspace}{/Shift}q");
    expect(await saved()).toContain("b<br>qc\n");
    expect(words(shown(element))).toEqual(["a", "b", "qc", "d"]);
    expect(await reopened()).toEqual(shown(element));

    editor.commands.undo();
    editor.commands.undo();
    expect(lines(await saved())).toBe(note);
  });

  it.each(Object.entries(marks))("keeps its place with Delete above it in a %s list", async (_kind, [top, sub]) => {
    const note = `${top}a\n${sub}b\n${top}c\n${sub}d`;
    const { user, element, editor, place, saved, reopened } = await open("wikitext", note);
    await place("b", true);
    await user.keyboard("{Delete}");
    await saved();
    expect(shown(element)).toEqual([">a", ">>b", ">>c", ">>d"]);
    expect(await reopened()).toEqual(shown(element));

    editor.commands.undo();
    expect(lines(await saved())).toBe(note);
  });

  it("moves the item as one bullet with Delete when it has no list of its own", async () => {
    const { user, element, place, saved, reopened } = await open("wikitext", "* a\n** b\n* c");
    await place("b", true);
    await user.keyboard("{Delete}");
    expect(await saved()).toBe("* a\n** b\n** c");
    expect(await reopened()).toEqual(shown(element));
  });

  it("takes the place of an empty item with Delete", async () => {
    const { user, element, place, saved, reopened } = await open("wikitext", "* a\n** b\n**\n* c");
    await place("");
    await user.keyboard("{Delete}q");
    expect(await saved()).toBe("* a\n** b\n** qc");
    expect(await reopened()).toEqual(shown(element));
  });

  it("keeps its place with Backspace below a numbered list in a task", async () => {
    const note = "* [ ] a\n** [ ] b\n**# c\n**# d";
    const { user, element, place, saved, reopened } = await open("wikitext", note);
    await place("d");
    await user.keyboard("{Backspace}");
    await saved();
    expect(words(shown(element))).toEqual(["a", "b", "c", "d"]);
    expect(await reopened()).toEqual(shown(element));
  });

  it("goes into an empty item above", async () => {
    const { user, element, place, saved, reopened } = await open("wikitext", "* a\n** b\n**\n* c");
    await place("c");
    await user.keyboard("{Shift>}{Backspace}{/Shift}q");
    expect(await saved()).toBe("* a\n** b\n** qc");
    expect(await reopened()).toEqual(shown(element));
  });

  it.each([
    ["Shift+Backspace", "{Shift>}{Backspace}{/Shift}", "c"],
    ["Delete", "{Delete}", "b"],
  ])("stays in order with %s in a Markdown note, which holds it", async (_name, keys, at) => {
    const { user, element, place, saved, reopened } = await open("Markdown", "- a\n  - b\n- c");
    await place(at, at === "b");
    await user.keyboard(keys);
    await saved();
    expect(words(shown(element))).toEqual(["a", "b", "c"]);
    expect(await reopened()).toEqual(shown(element));
  });
});
