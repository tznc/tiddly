/**
 * The `<!--srs:id-->` marker that a flashcard review writes on a card's line (see tiddly-srs/cards.ts). The rich editor
 * holds it as an invisible atom, with the space before it, which the card reader does not count as text either.
 */
import { Node, type Editor } from "@tiptap/core";
import { Fragment, Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type MarkdownIt from "markdown-it";
import { srsMarkerSource } from "./wikitext/types";

const NAME = "srsMarker";

const setupMarkdownIt = (md: MarkdownIt) => {
  // tiptap-markdown runs setup on every parse; register once.
  if (md.renderer.rules[NAME]) return;
  md.inline.ruler.before("html_inline", NAME, (state, silent) => {
    const marker = /<!--srs:([0-9a-z]+)-->/y;
    marker.lastIndex = state.pos;
    const match = marker.exec(state.src);
    if (!match) return false;
    if (!silent) {
      const space = /[ \t]*$/.exec(state.pending)![0];
      state.pending = state.pending.slice(0, state.pending.length - space.length);
      state.push(NAME, "", 0).meta = { id: match[1], space };
    }
    state.pos = marker.lastIndex;
    return true;
  });
  md.renderer.rules[NAME] = (tokens, index) => {
    const { id, space } = tokens[index].meta as { id: string; space: string };
    return `<span data-srs="${id}" data-space="${space}"></span>`;
  };
};

/**
 * The card's line around `pos`. A paragraph holds several lines: `softBreak` ends one, and so does `hardBreak` in
 * Markdown. In wikitext `<br>` stays on the same line of the note.
 */
function lineAt(editor: Editor, pos: number) {
  const $pos = editor.state.doc.resolve(pos);
  let start = $pos.start();
  let end = $pos.end();
  $pos.parent.forEach((node, offset) => {
    const at = $pos.start() + offset;
    const { name } = node.type;
    if (name !== "softBreak" && (name !== "hardBreak" || !("markdown" in editor.storage))) return;
    if (at < pos) start = at + node.nodeSize;
    else end = Math.min(end, at);
  });
  return { start, end, content: $pos.parent.content.cut(start - $pos.start(), end - $pos.start()) };
}

/** True when the line shows something that is not between `from` and `to`. */
function showsOutside(line: ReturnType<typeof lineAt>, from: number, to: number): boolean {
  let shows = false;
  line.content.forEach((node, offset) => {
    const at = line.start + offset;
    shows ||= node.type.name !== NAME && (at < from || at + node.nodeSize > to);
  });
  return shows;
}

/**
 * Before a key acts at the caret, moves the caret to the other side of the markers beside it, so that the key acts on
 * what the reader sees there. Backspace and Delete then remove that character themselves.
 */
function pressBeside(editor: Editor, dir: -1 | 1, remove: boolean): boolean {
  const { state, view } = editor;
  const { selection } = state;
  const { $from, from, to, empty } = selection;
  if (!empty) {
    if (!remove || !(selection instanceof TextSelection)) return false;
    // A line that the range leaves some of keeps its marker.
    const markers: ProseMirrorNode[] = [];
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (node.type.name === NAME && showsOutside(lineAt(editor, pos), from, to)) markers.push(node);
    });
    if (markers.length === 0) return false;
    const tr = state.tr.delete(from, to).insert(from, markers);
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from)));
    return true;
  }
  if (!$from.parent.inlineContent) return false;
  const line = lineAt(editor, from);
  const beside = (pos: number) => (dir < 0 ? state.doc.resolve(pos).nodeBefore : state.doc.resolve(pos).nodeAfter);
  let pos = $from.pos;
  while (beside(pos)?.type.name === NAME) pos += dir;
  if (pos === $from.pos) return false;
  // Nothing else is left on the line, so the key takes the line and its markers.
  if (remove && !showsOutside(line, from, from)) {
    view.dispatch(state.tr.delete(line.start, line.end));
    return false;
  }
  const next = beside(pos);
  if (remove && next) {
    const size = next.isText ? [...next.text!].at(dir < 0 ? -1 : 0)!.length : next.nodeSize;
    view.dispatch(state.tr.delete(Math.min(pos, pos + dir * size), Math.max(pos, pos + dir * size)).scrollIntoView());
    return true;
  }
  view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos)));
  return false;
}

/** Enter or a paste of lines beside a marker leaves it on the card's line: the first one, unless the card itself moves down. */
function breakLine(editor: Editor): boolean {
  const { state, view } = editor;
  const { $from, empty } = state.selection;
  const line = lineAt(editor, $from.pos);
  if (!empty || $from.pos === line.start) return false;
  const after = line.content.cut($from.pos - line.start);
  if (/::|\{\{c\d/.test(after.textBetween(0, after.size))) return false;
  const markers: ProseMirrorNode[] = [];
  const tr = state.tr;
  after.forEach((node, offset) => {
    if (node.type.name !== NAME) return;
    const pos = tr.mapping.map($from.pos + offset);
    tr.delete(pos, pos + node.nodeSize);
    markers.push(node);
  });
  if (markers.length === 0) return false;
  tr.insert($from.pos, markers);
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, $from.pos + markers.length)));
  return false;
}

/**
 * Text that is typed or pasted right after a marker goes before it: TiddlyWiki would draw the space that the marker
 * holds between the word and what was added to it.
 */
function stepBefore(view: EditorView): boolean {
  const { $from, empty } = view.state.selection;
  let pos = $from.pos;
  while (empty && view.state.doc.resolve(pos).nodeBefore?.type.name === NAME) pos--;
  if (pos === $from.pos) return false;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
  return true;
}

/** The pasted content without the markers whose id the note already has: two cards would share one schedule. */
function withoutIds(fragment: Fragment, taken: Set<string>): Fragment {
  const kept: ProseMirrorNode[] = [];
  fragment.forEach((node) => {
    if (node.type.name !== NAME) kept.push(node.copy(withoutIds(node.content, taken)));
    else if (!taken.has(node.attrs.id)) {
      taken.add(node.attrs.id);
      kept.push(node);
    }
  });
  return Fragment.from(kept);
}

export const SrsMarker = Node.create({
  name: NAME,
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  addAttributes: () => ({
    id: { default: "", parseHTML: (element) => element.getAttribute("data-srs") },
    space: { default: " ", parseHTML: (element) => element.getAttribute("data-space") ?? " " },
  }),
  parseHTML: () => [{ tag: "span[data-srs]" }],
  renderHTML: ({ node }) => ["span", { "data-srs": node.attrs.id, "data-space": node.attrs.space }],
  addKeyboardShortcuts() {
    const back = () => pressBeside(this.editor, -1, true);
    const forward = () => pressBeside(this.editor, 1, true);
    // The browser does arrows and word deletion itself, from the other side of the marker: else one arrow press only
    // crosses the marker, which looks like a press that does nothing.
    const left = () => pressBeside(this.editor, -1, false);
    const right = () => pressBeside(this.editor, 1, false);
    const enter = () => breakLine(this.editor);
    return {
      Backspace: back,
      "Shift-Backspace": back,
      Delete: forward,
      "Mod-Backspace": left,
      "Alt-Backspace": left,
      "Mod-Delete": right,
      "Alt-Delete": right,
      ArrowLeft: left,
      "Shift-ArrowLeft": left,
      ArrowRight: right,
      "Shift-ArrowRight": right,
      Enter: enter,
      "Shift-Enter": enter,
      "Mod-Enter": enter,
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleTextInput: (view, _from, _to, text) => {
            if (!stepBefore(view)) return false;
            view.dispatch(view.state.tr.insertText(text).scrollIntoView());
            return true;
          },
          handlePaste: (view, _event, slice) => {
            if (slice.content.childCount === 1 && slice.openStart > 0) stepBefore(view);
            else breakLine(this.editor);
            return false;
          },
          transformPasted: (slice, view) => {
            const taken = new Set<string>();
            view.state.doc.descendants((node) => {
              if (node.type.name === NAME) taken.add(node.attrs.id);
            });
            return new Slice(withoutIds(slice.content, taken), slice.openStart, slice.openEnd);
          },
        },
      }),
    ];
  },
  addStorage: () => ({
    markdown: {
      serialize(state: { write(text: string): void }, node: ProseMirrorNode) {
        state.write(srsMarkerSource(node.attrs));
      },
      parse: { setup: setupMarkdownIt },
    },
  }),
});
