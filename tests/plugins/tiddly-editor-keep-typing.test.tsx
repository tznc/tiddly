import { Editor as TiptapEditor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "../../src/App";
import { applyOutside, noteExtensions } from "../../src/wiki/plugins/tiddly-editor/Editor";
import { mergeOutside } from "../../src/wiki/plugins/tiddly-editor/merge-outside";
import { SAVE_NOW_EVENT } from "../../src/wiki/plugins/lib/save-now";
import { TestWiki } from "../test-utils";

vi.mock("../../src/wiki/plugins/tiddly-editor/merge-outside", async (original) => {
  const real = await original<typeof import("../../src/wiki/plugins/tiddly-editor/merge-outside")>();
  return { ...real, mergeOutside: vi.fn(real.mergeOutside) };
});

type Tw = {
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: { text: string } } | undefined;
    addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
  };
};
type Node = { isTextblock: boolean; textContent: string; nodeSize: number; content: { size: number } };
type Live = HTMLElement & {
  editor: {
    state: { doc: Node & { descendants(run: (node: Node, pos: number) => void): void; check(): void } };
    commands: {
      insertContent(text: string): boolean;
      setTextSelection(at: number): boolean;
      joinBackward(): boolean;
      deleteRange(range: { from: number; to: number }): boolean;
      undo(): boolean;
      redo(): boolean;
      focus(): boolean;
    };
    can(): { undo(): boolean };
  };
};

type Case = [
  name: string,
  note: string,
  steps: string,
  outside: string,
  saved: string | string[],
  undone?: string | string[],
];

const table = "|a|b|\n|c|d|";
const code = "```\nrun\n```";
const enter = (after: string) => `end:${after};enter;type:q`;
const list = "* milk\n* eggs";
const filled = "end:milk;enter;save;type:bread";

const cases: Case[] = [
  ["Enter, then a line appended", "a\n\nb", enter("a"), "a\n\nb\n\nz", "a\n\nq\n\nb\n\nz"],
  ["Enter, then a line added at that place", "a\n\nb", enter("a"), "a\n\nz\n\nb", "a\n\nq\n\nz\n\nb"],
  ["Enter, then the line above deleted", "a\n\nb", enter("a"), "b", "q\n\nb"],
  ["Enter, then a like line", "a\n\nb c", "end:a;enter;type:b d", "a\n\nb e c", "a\n\nb d\n\nb e c"],
  ["Enter before changed code", `a\n\n${code}`, enter("a"), "a\n\n```\nzrun\n```", "a\n\nq\n\n```\nzrun\n```"],
  ["Enter below a code block", `${code}\n\nb\n\nc`, enter("b"), `${code}\n\nb\n\nzc`, `${code}\n\nb\n\nq\n\nzc`],
  ["a new task, then a tick", "* [ ] a\n* [ ] b", enter("a"), "* [ ] a\n* [x] b", "* [ ] a\n* [ ] q\n* [x] b"],
  ["a saved bullet, then a change", list, filled, "* milk\n* 6 eggs", "* milk\n* bread\n* 6 eggs"],
  ["a saved empty bullet, then a line added below", list, filled, `${list}\n\nz`, "* milk\n* bread\n* eggs\n\nz"],
  ["a saved empty bullet of one item", "* milk", filled, "* milk\n* jam", "* milk\n* bread\n* jam"],
  [
    "typing after a rewritten line",
    "a\n\nbravo\n\nc",
    "end:bravo;type: t",
    "a\n\nxyz\n\nc",
    ["a\n\nxyz t\n\nc", "a\n\nbravo t\n\nxyz\n\nc"],
    "",
  ],
  [
    "typing in a rewritten word",
    "a\n\nbravo",
    "at:bravo:3;type:q",
    "a\n\nxyz",
    "a\n\nbraqvo\n\nxyz",
    "a\n\nbravo\n\nxyz",
  ],
  ["typing in a deleted paragraph", "a\n\nb\n\nc", "end:b;type: t", "a\n\nc", "a\n\nb t\n\nc", ""],
  ["a join", "a\n\nb\n\nc", "start:b;join", "a\n\nz b\n\nc", "a z b\n\nc", ["a\n\nz b\n\nc", "a\n\n z b\n\nc"]],
  ["a new last item, then an appended item", "* a\n* b", enter("b"), "* a\n* b\n* z", "* a\n* b\n* q\n* z"],
  ["a deleted last paragraph", "a\n\nb", "delete:b", "a\n\nb\n\nz", "a\n\nz", ["a\n\nb\n\nz", "a\n\nz\n\nb"]],
  ["a change above a line typed below a list", "a\n\n* i", "trail;type:q", "z\n\n* i", "z\n\n* i\n\nq"],
  ["a line appended under typing below a list", "a\n\n* i", "trail;type:q", "a\n\n* i\n\nz", "a\n\n* i\n\nq\n\nz"],
  ["a line appended under one typed below a task", "* [ ] i", "trail;type:q", "* [ ] i\n\nz", "* [ ] i\n\nq\n\nz"],
  ["a line appended under one typed below a table", table, "trail;type:q", `${table}\n\nz`, `${table}\n\nq\n\nz`],
  ["a line appended under one typed below code", code, "trail;type:q", `${code}\n\nz`, `${code}\n\nq\n\nz`],
  [
    "rows added on both sides",
    table,
    "end:d;tab;type:q",
    `${table}\n|e|f|`,
    [`${table}\n|q| |\n|e|f|`, `${table}\n|q||\n|e|f|`],
    [`${table}\n|e|f|`, `${table}\n| | |\n|e|f|`, `${table}\n|||\n|e|f|`],
  ],
  ["a column added while I type in a cell", table, "end:c;type:q", "|a|b|x|\n|c|d|y|", "|a|b|x|\n|cq|d|y|"],
  ["a cell line changes", "|a<br>b|c|\n|d|e|", "end:a;type:q", "|a<br>z b|c|\n|d|e|", "|aq<br>z b|c|\n|d|e|"],
  [
    "a list in a cell changes",
    "|a|<ul><li>b</li><li>c</li></ul>|",
    "end:b;type:q",
    "|a|<ul><li>b</li><li>z c</li></ul>|",
    "|a|<ul><li>bq</li><li>z c</li></ul>|",
  ],
  ["a nested item changes", "* a\n** b\n** c", enter("b"), "* a\n** b\n** z c", "* a\n** b\n** q\n** z c"],
  ["a quote line changes", "<<<\na\n\nb\n<<<", enter("a"), "<<<\na\n\nz b\n<<<", "<<<\na\n\nq\n\nz b\n<<<"],
  [
    "another code line changes",
    "```\na\nb\nc\n```",
    "at:a\nb\nc:1;type:q",
    "```\na\nb\nzc\n```",
    "```\naq\nb\nzc\n```",
  ],
  ["Undo keeps words typed into mine", "a b", "end:a b;type: x y;save", "a b x z y", "a b x z y", "a b x z y"],
];

const markdownTable = (note: string) => {
  const lines = note.split("\n");
  return lines
    .flatMap((line, i) => {
      if (!line.startsWith("|")) return [line];
      const row = `| ${line.slice(1, -1).split("|").join(" | ")} |`.replaceAll("|   |", "|  |");
      if (lines[i - 1]?.startsWith("|")) return [row];
      return [row, `|${" --- |".repeat(line.split("|").length - 2)}`];
    })
    .join("\n");
};

const inMarkdown = (note: string) =>
  markdownTable(note)
    .replace(/^<<<\n([^]*?)\n<<<$/gm, (_all, inner: string) => inner.replace(/^/gm, "> ").replace(/^> $/gm, ">"))
    .replace(/^\*\* /gm, "  - ")
    .replace(/^\* /gm, "- ");

const formats = [
  ["wikitext", undefined, (note: string) => note],
  ["Markdown", "text/x-markdown", inMarkdown],
] as const;

describe("Typing that is not saved when the note changes outside", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  let frame: Window & typeof globalThis;
  const pastTheSaveDelay = async (ms = 300) => {
    for (let passed = 0; passed < ms; passed += 150) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      frame.dispatchEvent(new frame.Event(SAVE_NOW_EVENT));
    }
  };

  const open = async (notes: Record<string, unknown>[]) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    frame = iframeWin as typeof frame;
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    for (const note of notes) tw.wiki.addTiddler(note);
    tw.wiki.addTiddler({ title: "$:/StoryList", list: notes.map((note) => note.title).join(" ") });
    const editors = await waitFor(
      () => {
        const found = iframeBody.querySelectorAll<Live>(".ProseMirror");
        expect(found).toHaveLength(notes.length);
        return [...found];
      },
      { timeout: 15000 },
    );
    const stored = (title: string) => tw.wiki.getTiddler(title)!.fields.text;
    const write = (title: string, text: string) => tw.wiki.addTiddler({ ...tw.wiki.getTiddler(title)!.fields, text });
    return { tw, user, editors, stored, write };
  };

  const rows = formats.flatMap(([kind, type, convert]) =>
    cases.map((row) => [`${kind}: ${row[0]}`, type, convert, row] as const),
  );

  it.each(rows)("%s", async (_title, type, convert, [, note, steps, outside, saved, undone]) => {
    const { user, editors, stored, write } = await open([
      { title: "Host", text: convert(note), ...(type && { type }) },
    ]);
    const [{ editor }] = editors;
    const read = () =>
      stored("Host")
        .trim()
        .replace(/\n{3,}/g, "\n\n")
        .replace(/(?<=- \[[ x]\] .*)\n\n(?=- \[)/g, "\n");
    const block = (words: string) => {
      let found!: { pos: number; node: Node };
      editor.state.doc.descendants((node, pos) => {
        if (node.isTextblock && node.textContent === words) found = { pos, node };
      });
      return found;
    };
    await user.click(editors[0]);
    editor.commands.focus();
    for (const step of steps.split(";")) {
      const [verb, ...rest] = step.split(":");
      const text = rest.join(":");
      if (verb === "end") editor.commands.setTextSelection(block(text).pos + 1 + block(text).node.content.size);
      if (verb === "start") editor.commands.setTextSelection(block(text).pos + 1);
      if (verb === "at") editor.commands.setTextSelection(block(rest[0]).pos + 1 + Number(rest[1]));
      if (verb === "trail") editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      if (verb === "enter") await user.keyboard("{Enter}");
      if (verb === "tab") await user.keyboard("{Tab}");
      if (verb === "type") editor.commands.insertContent(text);
      if (verb === "join") editor.commands.joinBackward();
      if (verb === "delete") {
        const { pos, node } = block(text);
        editor.commands.deleteRange({ from: pos, to: pos + node.nodeSize });
      }
      if (verb === "save") await pastTheSaveDelay();
    }
    write("Host", convert(outside));
    await pastTheSaveDelay();
    editor.state.doc.check();
    await waitFor(() => expect([saved].flat().map(convert)).toContain(read()));
    const merged = read();

    let undos = 0;
    for (; editor.can().undo() && undos < 20; undos++) editor.commands.undo();
    editor.state.doc.check();
    await pastTheSaveDelay();
    if (undone !== "") await waitFor(() => expect([undone ?? outside].flat().map(convert)).toContain(read()));

    while (undos-- > 0) editor.commands.redo();
    editor.state.doc.check();
    await pastTheSaveDelay();
    await waitFor(() => expect(read()).toBe(merged));
  });

  it.each([
    ["a read-only note", { "editor.readonly": "yes" }, "*a\n*b"],
    ["spacing that the note cannot hold, with nothing typed", {}, "* a  \n* b"],
  ])("writes nothing for %s", async (_name, fields, text) => {
    const { stored, write } = await open([{ title: "Host", text: "* a", ...fields }]);
    write("Host", text);
    await pastTheSaveDelay(600);
    expect(stored("Host")).toBe(text);
  });

  it("stops saving when another writer keeps putting back what the format cannot hold", async () => {
    const note = { title: "Host", text: "- a\n  - b\n  - c", type: "text/x-markdown" };
    const { tw, user, editors, stored, write } = await open([note]);
    const [{ editor }] = editors;
    const caret = (words: string) =>
      editor.state.doc.descendants((node, pos) => {
        if (node.isTextblock && node.textContent === words) editor.commands.setTextSelection(pos + 1);
      });
    await user.click(editors[0]);
    caret("b");
    editor.commands.joinBackward();
    caret("c");
    await user.keyboard("{Enter}");
    await pastTheSaveDelay();
    const other = "- a\n\n  ## b\n\n  - c";
    let writes = 0;
    tw.wiki.addEventListener("change", (changes) => {
      if ("Host" in changes && stored("Host") !== other && ++writes < 20) setTimeout(write, 0, "Host", other);
    });
    write("Host", other);
    await pastTheSaveDelay(3000);
    expect(writes).toBeGreaterThan(0);
    expect(writes).toBeLessThan(8);
  });

  it("settles two editors that share a note, with both sides typing", async () => {
    const text = "a\n\nb";
    const { tw, user, editors, stored, write } = await open(["One", "Two"].map((title) => ({ title, text })));
    let writes = 0;
    tw.wiki.addEventListener("change", (changes) => {
      for (const [from, to] of [
        ["One", "Two"],
        ["Two", "One"],
      ]) {
        if (from in changes && stored(from) !== stored(to)) writes += setTimeout(write, 50, to, stored(from)) ? 1 : 0;
      }
    });
    for (const [i, typed] of ["x", "y"].entries()) {
      await user.click(editors[i]);
      editors[i].editor.commands.setTextSelection(i ? 5 : 2);
      editors[i].editor.commands.insertContent(typed);
    }
    await pastTheSaveDelay(2000);
    const settled = writes;
    await pastTheSaveDelay(1000);
    expect(writes).toBe(settled);
    expect(stored("One")).toBe("ax\n\nby");
    expect(stored("Two")).toBe("ax\n\nby");
  });

  const doc = (...lines: string[]) => ({
    type: "doc",
    content: lines.map((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] })),
  });

  it.each([
    ["throws", () => void expect.unreachable()],
    [
      "leaves a document that is not valid",
      (tr: Transaction) => void tr.replaceWith(0, 0, tr.doc.type.schema.nodes.bulletList.create()),
    ],
  ])("keeps both sides, each block once, when the merge %s", (_name, broken) => {
    const editor = new TiptapEditor({ extensions: noteExtensions("Host", false, ""), content: doc("a", "mine", "b") });
    vi.mocked(mergeOutside).mockImplementationOnce(broken);
    vi.spyOn(console, "warn").mockImplementationOnce(() => {});
    applyOutside(editor, doc("a", "b", "theirs"), doc("a", "b"));
    expect(editor.getText()).toBe("a\n\nmine\n\nb\n\ntheirs");
    editor.state.doc.check();
    editor.commands.undo();
    expect(editor.getText()).toContain("theirs");
    editor.destroy();
  });
});
