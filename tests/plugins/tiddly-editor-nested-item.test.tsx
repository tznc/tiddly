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

describe("An empty item at the top of a nested list", () => {
  const cases = [
    ["wikitext", "bullet", "* a\n** b\n** c"],
    ["wikitext", "numbered", "# a\n## b\n## c"],
    ["wikitext", "task", "* [ ] a\n** [ ] b\n** [ ] c"],
    ["Markdown", "bullet", "- a\n  - b\n  - c"],
    ["Markdown", "numbered", "1. a\n   1. b\n   2. c"],
    ["Markdown", "task", "- [ ] a\n  - [ ] b\n  - [ ] c"],
  ] as const;

  it.each(cases)("leaves the line above as it is in a %s %s list", async (format, _kind, note) => {
    const { user, element, editor, place, saved, reopened } = await open(format, note);
    await place("b");
    await user.keyboard("{Backspace}");
    await place("c");
    await user.keyboard("{Enter}");
    await saved();
    const lines = shown(element);
    expect(lines.join(" ")).toMatch(/b .*c$/);
    expect(await reopened()).toEqual(lines);

    editor.commands.undo();
    editor.commands.undo();
    expect((await saved()).replace(/\n\n/g, "\n")).toBe(note);
  });

  it("leaves the line above as it is when the empty item gets a space", async () => {
    const { user, element, place, saved, reopened } = await open("Markdown", "- a\n  - b");
    await place("b");
    await user.keyboard("{Enter}{ArrowUp}");
    await place("");
    await user.keyboard(" ");
    await saved();
    expect(await reopened()).toEqual(shown(element).map((line) => line.trimEnd()));
  });

  it("saves an empty item between others as it was", async () => {
    const { user, place, saved } = await open("Markdown", "- a\n- \n- c");
    await place("c", true);
    await user.keyboard("d");
    expect(await saved()).toBe("- a\n- \n- cd");
  });

  it("opens a quote with such a list without a heading", async () => {
    const { user, element, place, saved, reopened } = await open("Markdown", "> - a\n>   - b");
    await place("b");
    await user.keyboard("{Enter}");
    await saved();
    expect(await reopened()).toEqual(shown(element));
  });
});
