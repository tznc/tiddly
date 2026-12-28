// The `<!--srs:id-->` marker of a reviewed flashcard (see tiddly-srs/cards.ts). The rich editor holds it as an
// invisible atom, with the space before it, which the card reader does not count as text either.
import { Node, type Editor } from "@tiptap/core";
import { Fragment, Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";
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

// The card's line around `pos`. A paragraph holds several lines: `softBreak` ends one, and so does `hardBreak` in
// Markdown. In wikitext `<br>` stays on the same line of the note.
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

// Before a key acts at the caret, moves the caret past the markers beside it, so that the key acts on what the reader
// sees there. Backspace and Delete then remove that character themselves.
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
    const bind = (run: () => boolean, ...keys: string[]) => Object.fromEntries(keys.map((key) => [key, run]));
    const beside = (dir: -1 | 1, remove: boolean) => () => pressBeside(this.editor, dir, remove);
    // The browser does arrows and word deletion itself, from the other side of the marker: else one arrow press only
    // crosses the marker, which looks like a press that does nothing.
    return {
      ...bind(beside(-1, true), "Backspace", "Shift-Backspace"),
      ...bind(beside(1, true), "Delete"),
      ...bind(beside(-1, false), "Mod-Backspace", "Alt-Backspace", "ArrowLeft", "Shift-ArrowLeft"),
      ...bind(beside(1, false), "Mod-Delete", "Alt-Delete", "ArrowRight", "Shift-ArrowRight"),
      ...bind(() => breakLine(this.editor), "Enter", "Shift-Enter", "Mod-Enter"),
    };
  },
  addProseMirrorPlugins() {
    // What the drop in hand takes away from its old place; undefined when there is no drop.
    let dragged: { from: number; to: number } | null | undefined;
    const copyKey = /Mac/.test(navigator.platform) ? "altKey" : "ctrlKey";
    // Text typed or pasted right after a marker goes before it: else TiddlyWiki draws the marker's space inside a word.
    const stepBefore = () => pressBeside(this.editor, -1, false);
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            drop: (view, event) => {
              const drag = view.dragging as { node?: { from: number; to: number } } | null;
              dragged = drag && !event[copyKey] ? (drag.node ?? view.state.selection) : null;
              return false;
            },
            paste: () => {
              dragged = undefined;
              return false;
            },
          },
          handleTextInput: (view, _from, _to, text) => {
            const { selection } = view.state;
            stepBefore();
            if (view.state.selection === selection) return false;
            view.dispatch(view.state.tr.insertText(text).scrollIntoView());
            return true;
          },
          handlePaste: (_view, _event, slice) => {
            if (slice.content.childCount === 1 && slice.openStart > 0) stepBefore();
            else breakLine(this.editor);
            return false;
          },
          transformPasted: (slice, view) => {
            // A move drag takes its text along, and a paste replaces the selection: those ids are free.
            const gone = dragged === undefined ? view.state.selection : dragged;
            dragged = undefined;
            const taken = new Set<string>();
            view.state.doc.descendants((node, pos) => {
              if (node.type.name === NAME && !(gone && pos >= gone.from && pos < gone.to)) taken.add(node.attrs.id);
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
