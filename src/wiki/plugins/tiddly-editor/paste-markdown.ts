/** Pasted plain text with Markdown block marks or `[text](url)` becomes headings, lists and links. */
import { Extension } from "@tiptap/core";
import { DOMParser, type ResolvedPos, type Slice } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

const MARKS = /^ {0,3}(?:(?:#{1,6}|[-*+]|\d{1,3}[.)]) |>|```|~~~)|\[[^\]\n]+\]\((?:[a-z]+:|[#/])[^\s)]*\)/im;

// `! a`, `** a`, `#* a`, `; a`, `: a` and `# a` on two lines in a row are wikitext, and so is a table row where no
// line is a Markdown table's `|---|`: read as Markdown they would change.
export const WIKITEXT_MARKS =
  /^(?:!+[ \t]*[^![\s]|\*{2,}[ \t]|[*#]*(?:\*#|#\*)|# .*\r?\n# |;|:(?!-))|(?<![\s\S])(?![\s\S]*^[ \t]*\|?(?:[ \t]*:?-+:?[ \t]*\|)+[ \t:-]*$)[\s\S]*?^\|.*\|[cfhk]?[ \t]*$/m;

const cells = (row: string) => row.replace(/^[>\s]*\|?|\|\s*$/g, "").split(/(?<!\\)\|/).length;

// A Markdown table drops the cells of a row that is wider than its `|---|` line.
const losesCells = (text: string) => {
  let width = 0;
  return text.split("\n").some((line) => {
    if (/^[>\s]*(?=.*\|)(?=.*-)[|:\- \t\r]+$/.test(line)) width = cells(line);
    else if (!/[^>\s]/.test(line)) width = 0;
    return width > 0 && cells(line) > width;
  });
};

// A table cell holds one line, and inline code holds text only. ProseMirror never asks in a code block.
const keepsText = ($pos: ResolvedPos) =>
  $pos.marks().some((mark) => mark.type.spec.code) ||
  Array.from({ length: $pos.depth + 1 }, (_, depth) => $pos.node(depth)).some(
    (node) => node.type.spec.tableRole === "table",
  );

// Ctrl+Shift+V, not Shift+Insert. ProseMirror has no public way to ask, so this is its own test.
const pastesAsText = (view: EditorView) => {
  const { input } = view as unknown as { input: { shiftKey: boolean; lastKeyCode: number | null } };
  return input.shiftKey && input.lastKeyCode !== 45;
};

type Markdownit = {
  set(options: { breaks: boolean }): void;
  disable(rule: string): void;
  enable(rule: string): void;
};
type Reader = { markdown: { parser: { md: Markdownit; parse(t: string): string } } };

// A list of bullets and tasks is two lists here, or the editor adds an empty task before a bullet.
const splitMixedLists = (html: string) => {
  const { body } = new window.DOMParser().parseFromString(html, "text/html");
  for (const list of body.querySelectorAll('ul[data-type="taskList"]')) {
    let part: Element | undefined;
    for (const item of Array.from(list.children)) {
      const task = item.hasAttribute("data-type");
      if (part?.hasAttribute("data-type") !== task) {
        part = list.cloneNode() as Element;
        if (!task) part.removeAttribute("data-type");
        list.before(part);
      }
      part.append(item);
    }
    list.remove();
  }
  return body.innerHTML;
};

/**
 * Reads Markdown with each line kept, where a note would join the lines of a paragraph. A line such as
 * `[error]: timeout` stays as text: read as a link definition it would not show.
 */
export const readPasted = (storage: unknown, text: string) => {
  const { parser } = (storage as Reader).markdown;
  parser.md.set({ breaks: true });
  parser.md.disable("reference");
  const html = parser.parse(text);
  parser.md.set({ breaks: false });
  parser.md.enable("reference");
  // The space after a task's box is still in its text, and a paste keeps spaces.
  return splitMixedLists(html.replace(/(data-type="taskItem"[^>]*>(?:<p>)?) /g, "$1"));
};

/** `toHtml` reads Markdown the way a Markdown note does. Text that matches `keep` stays as it is. */
export const PasteMarkdown = Extension.create<{ toHtml?: (markdown: string) => string; keep?: RegExp }>({
  name: "pasteMarkdown",
  addProseMirrorPlugins() {
    const { keep } = this.options;
    const toHtml = this.options.toHtml ?? ((text: string) => readPasted(this.editor.storage, text));
    return [
      new Plugin({
        props: {
          clipboardTextParser: (text, $context, plain, view) => {
            // Undefined leaves the text to ProseMirror.
            if (plain || keepsText($context) || !MARKS.test(text) || keep?.test(text) || losesCells(text))
              return undefined as unknown as Slice;
            const { body } = new window.DOMParser().parseFromString(toHtml(text), "text/html");
            return DOMParser.fromSchema(view.state.schema).parseSlice(body, {
              context: $context,
              preserveWhitespace: true,
            });
          },
          // Dispatched without the paste mark, or Tiptap still turns `**a**` and addresses into formatting.
          handlePaste: (view, _event, slice) => {
            if (!pastesAsText(view)) return false;
            view.dispatch(view.state.tr.replaceSelection(slice).setMeta("preventAutolink", true).scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});
