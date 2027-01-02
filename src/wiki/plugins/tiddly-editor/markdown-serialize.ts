// tiptap-markdown writes some text that reads back as something else: a mark as `**`, typed text as a
// list, a quote's marker inside its bold. This replaces those parts of its serializer.
import { type Editor, Extension } from "@tiptap/core";
import { Fragment, type Mark, type Node } from "@tiptap/pm/model";
import { MarkdownSerializerState } from "prosemirror-markdown";

// Stand-ins while a line is put together, from control codes that notes do not hold. A `\` added
// early must not be escaped a second time. A code above U+00FF would make a long note slower to save.
const BACKSLASH = "\u0001";
const OPEN = "\u0002";
const CLOSE = "\u0003";

type Storage = { serializer: Serializer };
const storageOf = (editor: Editor) => (editor.storage as unknown as { markdown: Storage }).markdown;

/** What can stand before the text of a line: quote, list and task markers. */
const MARKERS = /^(?:[ \t>]|(?:[-*+]|\d+[.)]) |\[[ x]\] )*/i;

/** Marks what would turn a line of text into a list, a heading, a definition or code. */
function escapeLineStart(line: string, blockStart: boolean, afterParagraph: boolean, note: Note): string {
  let out = line;
  // A backslash already goes before `-`, `+ `, `#` and `1. ` at the start of a block.
  if (!blockStart) out = out.replace(/^(?=-(\s|-*\s*$)|\+(\s|$)|#{1,6}(\s|$)|=+\s*$)/, BACKSLASH);
  out = out.replace(blockStart ? /^(\d{1,9})(?=\)(\s|$)|\.$)/ : /^(1)(?=[.)](\s|$))/, `$1${BACKSLASH}`);
  // A definition, unless the note has one already.
  if ((!blockStart || afterParagraph) && /^:\s/.test(out) && !note.defines) out = BACKSLASH + out;
  // Four spaces make a code block, and Markdown drops the spaces of a line that starts with fewer.
  return out.replace(/^(?: {4}| {0,3}\t|\u00a0)[ \t\u00a0]*/, (space) => {
    // TiddlyWiki trims a no-break space, so it is written as an entity. One that the note holds as
    // the character stays as it is.
    if (note.held.has(space)) return space;
    return space.replace(/\t/g, "    ").replace(/[ \u00a0]/g, "&nbsp;");
  });
}

/** Typed text that would be read as the character it names. */
const CODE = /&(?=(?:#\d+|#x[\da-f]+|amp|lt|gt|quot|apos|nbsp|copy|reg|trade|hellip|mdash|ndash);)/gi;

type Note = { defines: boolean; held: Set<string | undefined> };

/** A paragraph that is saved as nothing: empty, or only spaces and line breaks. */
const isBlank = (paragraph: Node | null) =>
  !!paragraph?.content.content.every((part) => part.type.name === "hardBreak" || /^[ \t]*$/.test(part.text ?? "-"));

/** Read once for each save: to search a long note for every line takes far longer. */
const readNote = (source: string): Note => ({
  defines: /^[ \t>]*:[ \t]/m.test(source),
  held: new Set(source.split("\n").map((line) => /^\u00a0+/.exec(line.replace(MARKERS, ""))?.[0])),
});

const PUNCTUATION = /[\p{P}\p{S}]/u;
const WORD = /[^\s\p{P}!-/:-@[-`{-~]/u;
const entity = (char: string) => `&#${char.codePointAt(0)};`;
const FIRST_RUN = /^(?:(?:[\u0002\u0003]\*+)+|(?:[\u0002\u0003]~+)+)/;
const LAST_RUN = /(?:(?:[\u0002\u0003]\*+)+|(?:[\u0002\u0003]~+)+)$/;

/**
 * A space just inside a mark makes its `**` plain text, so it goes outside. A mark that then holds
 * nothing, or that closes only to open again, is left out.
 */
function tidyMarks(text: string): string {
  let out = text;
  let before: string;
  do {
    before = out;
    out = out
      .replace(/([\u0002\u0003])([*~]+)(?!\1)[\u0002\u0003]\2(?![*~])/g, "")
      .replace(/((?:\u0002[*~]+)+)([^\S\n]+)/g, "$2$1")
      .replace(/([^\S\n]+)((?:\u0003[*~]+)+)/g, "$2$1");
  } while (out !== before);
  return out;
}

/**
 * `**` and the like open or close only where CommonMark allows: not between a letter and punctuation.
 * Writing that letter as an entity makes it punctuation in the source, and the same letter on the page.
 */
const fixMarks = (text: string): string =>
  tidyMarks(text)
    .replace(/(.?)((?:[\u0002\u0003][*~]+)+)(?=(.?))/gu, (_, before: string, marks: string, after: string) => {
      // `~~` beside `**` is two runs, and only the one next to the letter matters.
      const opens = FIRST_RUN.exec(marks)![0].includes(OPEN) && PUNCTUATION.test(after) && WORD.test(before);
      return (opens ? entity(before) : before) + marks;
    })
    .replace(/(?<=(.?))((?:[\u0002\u0003][*~]+)+)(.?)/gu, (_, before: string, marks: string, after: string) => {
      const closes = LAST_RUN.exec(marks)![0].includes(CLOSE) && PUNCTUATION.test(before) && WORD.test(after);
      return marks.replace(/[\u0002\u0003]/g, "") + (closes ? entity(after) : after);
    });

type Serialize = (state: State, node: Node, parent: Node, index: number) => void;
// The package's types leave the constructor out.
type NewState = new (nodes: Record<string, Serialize>, marks: unknown, options: { hardBreakNodeName: string }) => State;

class State extends MarkdownSerializerState {
  /** Set by the table serializer. Tables are left as they were. */
  inTable = false;
  declare out: string;
  declare closed: Node | null;
  declare atBlockStart: boolean;
  declare inAutolink?: boolean;

  esc(text: string, startOfLine?: boolean): string {
    let out = super.esc(text, startOfLine);
    // The serializer leaves a `_` inside a word, so `__a__` kept two that make italics. An escape
    // is matched whole, so that its `_` does not get a second backslash.
    if (/__[^]*__/.test(text))
      out = out.replace(/(\\.)|_/g, (match, escaped: string | undefined, at: number) =>
        !escaped && (out.startsWith("\\_", at + 1) || out.startsWith("\\_", at - 2)) ? "\\_" : match,
      );
    return out.replaceAll(BACKSLASH, "\\");
  }

  markString(mark: Mark, open: boolean, parent: Node, index: number): string {
    const value = super.markString(mark, open, parent, index);
    return ["bold", "italic", "strike"].includes(mark.type.name) ? (open ? OPEN : CLOSE) + value : value;
  }
}

const nodes = (note: Note): Record<string, Serialize> => {
  const text: Serialize = (state, node, parent, index) => {
    // The address between `<` and `>` is read as written.
    let line = state.inAutolink ? node.text! : node.text!.replace(CODE, `${BACKSLASH}&`);
    if (!state.inTable) {
      const blockStart = state.atBlockStart;
      // Not `state.out`: to read it for each text takes a long note far longer.
      const afterBreak = index > 0 && parent.child(index - 1).type.name === "hardBreak";
      if (node.marks.length === 0 && (blockStart || afterBreak))
        line = escapeLineStart(line, blockStart, state.closed?.type.name === "paragraph", note);
    }
    state.text(line.replace(/</g, "&lt;").replace(/>/g, "&gt;"));
  };

  // `-`, then `*`: two lists of a kind with the same sign would be read as one.
  const list: Serialize = (state, node, parent, index) => {
    let before = 0;
    while (before < index && parent.child(index - before - 1).type === node.type) before++;
    state.renderList(node, "  ", () => (before % 2 ? "* " : "- "));
  };

  return {
    text,
    bulletList: list,
    taskList: list,
    listItem(state, node, _parent, index) {
      // An empty marker that opens a list right under a line of text underlines it as a heading, or is read as more
      // of that line.
      const blank = isBlank(node.firstChild);
      const bare = !index && blank && /[^>\s].*\n[ \t>]*(?:[-*+]|\d+[.)]) $/.test(state.out);
      if (bare) state.write("&#32;");
      const start = state.out.length;
      state.renderContent(node);
      // An item cannot begin with two blank lines: what stands below the first would no longer be in it.
      if (blank && !bare && /^[ \t]*\n[ \t>]*\n/.test(state.out.slice(start)))
        state.out = `${state.out.slice(0, start)}&#32;${state.out.slice(start)}`;
    },
    taskItem(state, node) {
      state.write(node.attrs.checked ? "[x] " : "[ ] ");
      // Without anything after the box, it is text.
      if (isBlank(node.firstChild)) state.write("&#32;");
      state.renderContent(node);
    },
    codeBlock(state, node) {
      const fences = node.textContent.match(/^ {0,3}`{3,}/gm) ?? [];
      const fence = "`".repeat(Math.max(3, ...fences.map((found) => found.trim().length + 1)));
      state.write(`${fence}${node.attrs.language || ""}\n`);
      state.text(node.textContent, false);
      state.ensureNewLine();
      state.write(fence);
      state.closeBlock(node);
    },
    paragraph(state, node, parent, index) {
      // One to three spaces after the marker move the item's text column, and a list below is no longer in the item.
      // Markdown drops them on the page. From four on they are written as `&nbsp;`.
      // Inside a code span or a link, a space is after the backtick or the bracket, and stays.
      const inside = node.firstChild?.marks.some((mark) => mark.type.name === "code" || mark.type.name === "link");
      const start =
        index === 0 && !inside && /Item$/.test(parent.type.name)
          ? node.textBetween(0, node.content.size, "", "\ufffc")
          : "";
      const spaces = /^ {1,3}(?![ \t])/.exec(start)?.[0].length;
      state.renderInline(spaces ? node.cut(spaces) : node);
      state.closeBlock(node);
    },
    heading(state, node) {
      const { level } = node.attrs;
      const isBreak = (part?: Node) => part?.type.name === "hardBreak";
      const parts = [...node.content.content];
      // A break at either end shows nothing, and would leave `---` alone on its line, as a divider.
      while (isBreak(parts[0])) parts.shift();
      while (isBreak(parts[parts.length - 1])) parts.pop();
      // Only the underlined form of levels 1 and 2 can hold a line break.
      if (parts.some(isBreak) && level <= 2 && !state.inTable) {
        state.renderInline(node.copy(Fragment.from(parts)));
        state.ensureNewLine();
        state.write(level === 1 ? "===" : "---");
      } else {
        const space = (part: Node) => (isBreak(part) ? node.type.schema.text(" ", part.marks) : part);
        state.write(`${"#".repeat(level)} `);
        state.renderInline(node.copy(Fragment.from(parts.map(space))), false);
      }
      state.closeBlock(node);
    },
  };
};

/** A list item that starts with a list has no line of its own, and the editor would drop the item. */
export function keepEmptyItems(element: HTMLElement): void {
  for (const item of element.querySelectorAll("li")) {
    const first = [...item.childNodes].find((child) => child.nodeType !== 3 || child.textContent!.trim());
    if (!/^(UL|OL)$/.test(first?.nodeName ?? "")) continue;
    // A paragraph makes a list loose, unless the list says it is tight.
    const list = item.parentElement!;
    if (!list.querySelector("p")) list.setAttribute("data-tight", "true");
    item.prepend(element.ownerDocument.createElement("p"));
  }
}

type Serializer = { nodes: Record<string, Serialize>; marks: unknown; serialize(doc: Node): string };

/** For a note that changed outside: what it holds decides how a line is written. */
export const setSource = (editor: Editor, source: string) => {
  const storage = (editor.storage as unknown as { losslessMarkdown?: { source: string } }).losslessMarkdown;
  if (storage) storage.source = source;
};

/** `source` is the note as opened. Goes after `Markdown`. */
export const LosslessMarkdown = Extension.create<{ source: string }>({
  name: "losslessMarkdown",
  // Below Markdown's 50, so that its serializer is there.
  priority: 40,
  addOptions: () => ({ source: "" }),
  addStorage() {
    return { source: this.options.source, markdown: { parse: { updateDOM: keepEmptyItems } } };
  },
  onBeforeCreate() {
    const { serializer } = storageOf(this.editor);
    serializer.serialize = (doc) => {
      const merged = { ...serializer.nodes, ...nodes(readNote(this.storage.source)) };
      const state = new (State as unknown as NewState)(merged, serializer.marks, { hardBreakNodeName: "hardBreak" });
      state.renderContent(doc);
      // Once over the whole note: at the end of each block it takes a long note twice as long.
      return fixMarks(state.out);
    };
  },
});
