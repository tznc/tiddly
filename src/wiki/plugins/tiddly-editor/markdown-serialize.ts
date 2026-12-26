// tiptap-markdown writes some text that reads back as something else: a mark as `**`, typed text as a
// list, a quote's marker inside its bold. This replaces those parts of its serializer.
import { type Editor, Extension } from "@tiptap/core";
import { Fragment, type Mark, type Node } from "@tiptap/pm/model";
import { MarkdownSerializerState } from "prosemirror-markdown";

// Stand-ins while a line is put together, from the code points that no text holds. A `\` added
// early must not be escaped a second time.
const BACKSLASH = "\ufdd0";
const OPEN = "\ufdd2";
const CLOSE = "\ufdd3";

/** A transclusion. A `{{c1::…}}` card is meant to run. */
const BRACES = /\{\{(?!c\d+::)(?:[^{}]|\{[^{}]*\})*\}\}/g;
/** What TiddlyWiki or Markdown would run in typed text. */
const RUNS = [/&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);/gi, BRACES, /\^\^+|\^[^\s^]+\^/g];

const decodes = (entity: string) => new DOMParser().parseFromString(entity, "text/html").body.textContent !== entity;

type MarkdownIt = { parse(source: string, env: object): { type: string; map: [number, number] | null }[] };
type Storage = { serializer: Serializer; parser: { md: MarkdownIt } };
const storageOf = (editor: Editor) => (editor.storage as unknown as { markdown: Storage }).markdown;

/** `markdown` without its code, where nothing runs. `editor` is one of a Markdown note. */
export function withoutCode(editor: Editor, markdown: string): string {
  const { md } = storageOf(editor).parser;
  const lines = markdown.split("\n");
  for (const { type, map } of md.parse(markdown, {}))
    if (map && (type === "fence" || type === "code_block")) lines.fill("", ...map);
  return lines
    .join("\n")
    .replace(/\\[\\`]|(`+)(?:(?!\n[ \t]*\n)[^])*?(?<!`)\1(?!`)/g, (match, ticks?: string) => (ticks ? "" : match));
}

/** True when `source` has `found` with no backslash before it, so TiddlyWiki runs it there. */
const ran = (source: string, found: string): boolean => {
  for (let at = source.indexOf(found); at >= 0; at = source.indexOf(found, at + 1))
    if (source[at - 1] !== "\\") return true;
  return false;
};

/** `text` of the editor without the braces that `saved` holds as plain text. */
export const withoutLiteralBraces = (text: string, saved: string): string =>
  text.replace(BRACES, (found) => (ran(saved, found) ? found : "text"));

/** Marks the characters of `text` that need a backslash. What the note already ran stays as it was. */
function escapeRuns(text: string, source: string): string {
  const at = new Set<number>();
  for (const pattern of RUNS) {
    for (const { 0: found, index } of text.matchAll(pattern)) {
      // An entity in typed text is always literal: one that the note ran was read as its character.
      if (found[0] === "&" ? !decodes(found) : ran(source, found)) continue;
      const special = found[0] === "&" ? /^&/g : found[0] === "{" ? /^\{+/g : /\^/g;
      for (const part of found.matchAll(special))
        for (let i = 0; i < part[0].length; i++) at.add(index + part.index + i);
    }
  }
  return text.replace(/[&{^]/g, (char, i: number) => (at.has(i) ? BACKSLASH + char : char));
}

/** What can stand before the text of a line: quote, list and task markers. */
const MARKERS = /^(?:[ \t>]|(?:[-*+]|\d+[.)]) |\[[ x]\] )*/i;

/** Marks what would turn a line of text into a list, a heading, a definition or code. */
function escapeLineStart(line: string, blockStart: boolean, afterParagraph: boolean, source: string): string {
  let out = line;
  // A backslash already goes before `-`, `+ `, `#` and `1. ` at the start of a block.
  if (!blockStart) out = out.replace(/^(?=-(\s|-*\s*$)|\+(\s|$)|#{1,6}(\s|$)|=+\s*$)/, BACKSLASH);
  out = out.replace(blockStart ? /^(\d{1,9})(?=\)(\s|$)|\.$)/ : /^(1)(?=[.)](\s|$))/, `$1${BACKSLASH}`);
  // A definition, unless the note has one already.
  if ((!blockStart || afterParagraph) && !/^[ \t>]*:[ \t]/m.test(source)) out = out.replace(/^(?=:\s)/, BACKSLASH);
  // Four spaces make a code block, and Markdown drops the spaces of a line that starts with fewer.
  return out.replace(/^(?: {4}| {0,3}\t|\u00a0)[ \t\u00a0]*/, (space) => {
    const word = /^[^\s\\*_`~[\]&<>{}^\ufdd0]*/.exec(out.slice(space.length))![0];
    // TiddlyWiki trims a no-break space, so it is written as an entity. One that the note holds as
    // the character stays as it is.
    const held = (kept: string) => kept.replace(MARKERS, "").startsWith(space + word);
    if (!/[ \t]/.test(space) && source.split("\n").some(held)) return space;
    return space.replace(/\t/g, "    ").replace(/[ \u00a0]/g, "&nbsp;");
  });
}

const PUNCTUATION = /[\p{P}\p{S}]/u;
const WORD = /[^\s\p{P}!-/:-@[-`{-~]/u;
const entity = (char: string) => `&#${char.codePointAt(0)};`;

/**
 * `**` and the like open or close only where CommonMark allows: not between a letter and punctuation.
 * Writing that letter as an entity makes it punctuation in the source, and the same letter on the page.
 */
const fixMarks = (line: string): string =>
  line
    .replace(/(.?)((?:[\ufdd2\ufdd3][*~]+)+)(?=(.?))/gu, (_, before: string, marks: string, after: string) => {
      const opens = marks.includes(OPEN) && PUNCTUATION.test(after) && WORD.test(before);
      return (opens ? entity(before) : before) + marks;
    })
    .replace(/(?<=(.?))((?:[\ufdd2\ufdd3][*~]+)+)(.?)/gu, (_, before: string, marks: string, after: string) => {
      const closes = marks.includes(CLOSE) && PUNCTUATION.test(before) && WORD.test(after);
      return marks.replace(/[\ufdd2\ufdd3]/g, "") + (closes ? entity(after) : after);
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

  renderInline(parent: Node, fromBlockStart?: boolean): void {
    const from = this.out.length;
    super.renderInline(parent, fromBlockStart);
    this.out = this.out.slice(0, from) + fixMarks(this.out.slice(from));
  }
}

const nodes = (source: string): Record<string, Serialize> => {
  const text: Serialize = (state, node) => {
    let line = node.text!;
    if (!state.inTable) {
      line = escapeRuns(line, source);
      const blockStart = state.atBlockStart;
      if (node.marks.length === 0 && (blockStart || state.out.endsWith("\\\n")))
        line = escapeLineStart(line, blockStart, state.closed?.type.name === "paragraph", source);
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
    taskItem(state, node) {
      state.write(node.attrs.checked ? "[x] " : "[ ] ");
      // Without anything after the box, it is text.
      if (node.firstChild?.childCount === 0) state.write("&#32;");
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

/** `source` is the note as opened: wikitext that it runs there is not escaped. Goes after `Markdown`. */
export const LosslessMarkdown = Extension.create<{ source: string }>({
  name: "losslessMarkdown",
  // Below Markdown's 50, so that its serializer is there.
  priority: 40,
  addOptions: () => ({ source: "" }),
  addStorage: () => ({ markdown: { parse: { updateDOM: keepEmptyItems } } }),
  onBeforeCreate() {
    const { serializer } = storageOf(this.editor);
    const own = nodes(withoutCode(this.editor, this.options.source));
    serializer.serialize = (doc) => {
      const merged = { ...serializer.nodes, ...own };
      const state = new (State as unknown as NewState)(merged, serializer.marks, { hardBreakNodeName: "hardBreak" });
      state.renderContent(doc);
      return state.out;
    };
  },
});
