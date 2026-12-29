import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Editor from "./Editor";
import { lockReading } from "./reading";
import { WikitextPreview } from "./wikitext/WikitextPreview";

const saved = vi.fn();
const opened = vi.fn();

const stubWiki = (text: string, type?: string) => {
  const fields = { title: "Note", text, ...(type ? { type } : {}) };
  vi.stubGlobal("$tw", {
    Wiki: { parsers: {} },
    utils: { isLinkExternal: (to: string) => to.startsWith("https:"), decodeURIComponentSafe: decodeURIComponent },
    Tiddler: class {},
    wiki: {
      getTiddler: (title: string) => (title === "Note" ? { fields } : undefined),
      getTiddlerText: () => undefined,
      addTiddler: saved,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });
  return fields;
};

const open = (text: string, type?: string) => {
  const fields = stubWiki(text, type);
  return render(<Editor tiddler={{ fields }} tiddlerTitle="Note" readonly onOpenNote={opened} />);
};

beforeEach(() => vi.clearAllMocks());

afterEach(async () => {
  cleanup();
  await new Promise((done) => setTimeout(done, 10));
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("a read-only note in the rich editor", () => {
  it.each([
    ["wikitext", undefined, "[[Other]]"],
    ["Markdown", "text/x-markdown", "[Other](#Other)"],
  ])("follows a link in a %s note on a plain click", (_kind, type, text) => {
    const { container } = open(text, type);
    expect(fireEvent.click(container.querySelector("a")!)).toBe(false);
    expect(opened).toHaveBeenCalledWith("Other");
  });

  it("shows a code block's language as text, with no box to type in and no Run button", async () => {
    const { container } = open("```js\n1\n```");
    await waitFor(() => expect(container.querySelector("pre")).toBeTruthy());
    expect(container.querySelector("input, button")).toBeNull();
    expect(container.querySelector('[data-block="babelCodeBlock"]')!.textContent).toBe("js1");
  });

  it("draws an embed in a list as a chip that opens the note", () => {
    const { container } = open("* {{Other}}");
    const chip = container.querySelector<HTMLAnchorElement>(".tiddly-embed-chip")!;
    expect(chip.tagName).toBe("A");
    chip.setAttribute("contenteditable", "false");
    fireEvent.click(chip);
    expect(opened).toHaveBeenCalledWith("Other");
  });

  it("takes no typing in a pragma block, and never writes the note", async () => {
    const { container } = open("\\define m() x\n\nText");
    await waitFor(() => expect(container.querySelector("textarea")).toBeTruthy());
    expect(container.querySelector("textarea")!.readOnly).toBe(true);
    expect(saved).not.toHaveBeenCalled();
  });
});

describe("what a locked read view lets through", () => {
  const view = (html: string) => {
    const root = document.body.appendChild(document.createElement("div"));
    root.innerHTML = html;
    lockReading(root);
    return root;
  };

  it("stops a press on a control before it acts, and gives a field no focus", () => {
    const root = view('<button>Press</button><input type="checkbox"><div>Block</div>');
    const acted = vi.fn();
    for (const element of root.children) element.addEventListener("click", acted);
    for (const element of root.children) fireEvent.click(element);
    expect(acted).not.toHaveBeenCalled();
    expect(root.querySelector("input")!.checked).toBe(false);
    root.innerHTML = '<input><textarea></textarea><select></select><div contenteditable="true" tabindex="0"></div>';
    for (const element of root.querySelectorAll<HTMLElement>("input, textarea, select, div")) {
      element.focus();
      expect(document.activeElement).toBe(document.body);
    }
  });

  it("lets links, fold buttons and summaries work", () => {
    const root = view(
      '<a href="#x"><span>link</span></a><button data-reader>Fold</button><details><summary>More</summary></details><button class="tiddly-pdf-open">p. 1</button>',
    );
    const acted = vi.fn();
    const targets = root.querySelectorAll("span, [data-reader], summary, .tiddly-pdf-open");
    for (const element of targets) element.addEventListener("click", acted);
    for (const element of targets) fireEvent.click(element);
    expect(acted).toHaveBeenCalledTimes(4);
  });
});

describe("a preview of a note to read", () => {
  it("lets no control in it act, and shows its tasks as boxes", async () => {
    const acted = vi.fn();
    vi.stubGlobal("$tw", {
      rootWidget: {},
      wiki: {
        parseText: () => ({ tree: [] }),
        makeWidget: () => ({
          render: (parent: Element) => {
            parent.innerHTML = "<button></button><ul><li>[x] done</li></ul>";
            parent.querySelector("button")!.addEventListener("click", acted);
          },
          destroy: () => {},
        }),
      },
    });
    const { container } = render(<WikitextPreview text="x" reading />);
    fireEvent.click(container.querySelector("button")!);
    expect(acted).not.toHaveBeenCalled();
    await waitFor(() => expect(container.querySelector('[role="checkbox"]')).toBeTruthy());
  });
});

const CELLS = [
  ["lists", '<ul><li>a<ul><li>b</li></ul></li></ul><ol start="3"><li>c</li></ol>'],
  ["tasks", "<ul><li>[ ] open</li><li>[x] done</li></ul>"],
  ["blocks", "<h2>Head</h2><blockquote>quoted</blockquote><hr>"],
  ["code", '<pre><code class="language-js">x<br>  y</code></pre>'],
  ["embeds", "see {{Other}}<br>{{Sketch}}"],
];
const RICH = {
  wikitext: `|!h1|!h2|\n${CELLS.map(([name, cell]) => `|${name}|${cell}|`).join("\n")}\n|pipe|a&#124;b<br>two|`,
  Markdown: `| h1 | h2 |\n| --- | --- |\n${CELLS.map(([name, cell]) => `| ${name} | ${cell} |`).join("\n")}\n| pipe | a\\|b<br>two |`,
};

const stubNotes = (text: string, type?: string) => {
  const fields = stubWiki(text, type);
  const wiki = (globalThis as unknown as { $tw: { wiki: { getTiddler(title: string): unknown } } }).$tw.wiki;
  const note = wiki.getTiddler;
  wiki.getTiddler = (title) =>
    title === "Sketch" ? { fields: { title, type: "application/vnd.excalidraw+json" } } : note(title);
  return fields;
};

const shape = (root: Element) =>
  [...root.querySelectorAll("td, th")].map((cell) =>
    [...cell.querySelectorAll("p, ul, ol, li, h2, blockquote, hr, pre, a, input, .tiddly-embed-chip")]
      .filter((part) => !part.closest('[data-block="babelCodeBlock"] > div'))
      .map((part) => {
        if (part.matches("input")) return `box ${(part as HTMLInputElement).checked}`;
        const name = part.matches(".tiddly-embed-chip") ? "chip" : part.tagName;
        return `${name} ${part.textContent}`;
      }),
  );

describe.each([
  ["wikitext", undefined, RICH.wikitext],
  ["Markdown", "text/x-markdown", RICH.Markdown],
])("a rich table in a read-only %s note", (_kind, type, text) => {
  const show = async (readonly: boolean, onSave = vi.fn()) => {
    const fields = stubNotes(text, type);
    const view = render(
      <Editor tiddler={{ fields }} tiddlerTitle="Note" readonly={readonly} onSave={onSave} onOpenNote={opened} />,
    );
    await waitFor(() => expect(view.container.querySelector("table pre")).toBeTruthy());
    return { ...view, fields, dom: view.container.querySelector<HTMLElement>(".ProseMirror")! };
  };

  it("shows what the editor shows", async () => {
    const edited = shape((await show(false)).container);
    cleanup();
    const read = shape((await show(true)).container);
    expect(read).toEqual(edited);
    expect(read.flat()).toEqual(
      expect.arrayContaining(["box true", "chip Other", "chip Sketch", "H2 Head", "BLOCKQUOTE quoted", "HR "]),
    );
    expect(read.flat().join()).toContain("a|b");
  });

  it("takes no edit, and leaves the stored text as it is", async () => {
    const onSave = vi.fn();
    const { container, dom, fields } = await show(true, onSave);
    const before = shape(container);
    const { editor } = dom as unknown as { editor: import("@tiptap/core").Editor };
    const stored = JSON.stringify(editor.getJSON().content![0]);
    const cells = [...container.querySelectorAll("td")];
    for (const target of [dom, ...cells, ...container.querySelectorAll("li, pre, h2, input")]) {
      fireEvent.mouseDown(target);
      fireEvent.click(target);
      fireEvent.doubleClick(target);
      for (const key of ["Tab", "Enter", "Backspace", "Delete"]) fireEvent.keyDown(target, { key });
    }
    fireEvent.mouseDown(cells.at(-1)!, { shiftKey: true });
    editor.commands.setCellSelection({ anchorCell: cellAt(editor, 0), headCell: cellAt(editor, 3) });
    for (const key of ["Tab", "Enter", "Backspace", "Delete"]) fireEvent.keyDown(dom, { key });
    await new Promise((done) => setTimeout(done, 20));
    expect(JSON.stringify(editor.getJSON().content![0])).toBe(stored);
    expect(shape(container)).toEqual(before);
    expect(container.querySelector("textarea, input:not([type=checkbox])")).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
    expect(fields.text).toBe(text);
  });

  it("opens an embedded note or drawing from its name on a plain click, also under a selection", async () => {
    const { container, dom } = await show(true);
    const { editor } = dom as unknown as { editor: import("@tiptap/core").Editor };
    editor.commands.selectAll();
    const chips = [...container.querySelectorAll<HTMLElement>(".tiddly-embed-chip")];
    expect(chips.map((chip) => chip.tagName)).toEqual(["A", "A"]);
    window.getSelection()?.removeAllRanges();
    for (const chip of chips) {
      chip.setAttribute("contenteditable", "false");
      fireEvent.click(chip);
    }
    expect(opened.mock.calls).toEqual([["Other"], ["Sketch"]]);
  });
});

function cellAt(editor: import("@tiptap/core").Editor, index: number): number {
  const found: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "tableCell") found.push(pos);
  });
  return found[index];
}

describe("a code block in a table cell", () => {
  it.each([false, true])("keeps its header's controls out of the column's width, read only %s", async (readonly) => {
    const fields = stubNotes('|<pre><code class="language-sh">x</code></pre>|');
    const { container } = render(<Editor tiddler={{ fields }} tiddlerTitle="Note" readonly={readonly} />);
    await waitFor(() => expect(container.querySelector('td [data-block="babelCodeBlock"]')).toBeTruthy());
    const block = container.querySelector('td [data-block="babelCodeBlock"]')!;
    expect([...block.classList]).toContain("min-w-40");
    expect([...block.firstElementChild!.classList]).toContain("[contain:inline-size]");
  });
});
