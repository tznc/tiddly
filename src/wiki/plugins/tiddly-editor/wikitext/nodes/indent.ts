import { Extension, type Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { keptIndents, parseWiki } from "../serializeWikitext";
import { INDENT_TYPES, type WikiNodeJSON } from "../types";

// Tab means something else inside these.
const OWN_TAB = new Set(["bulletList", "orderedList", "taskList", "definitionList", "table", "codeBlock"]);

const keptIn = (doc: Node) => keptIndents(doc.toJSON().content as WikiNodeJSON[], parseWiki);

const hidden = new WeakMap<Node, DecorationSet>();

/** Takes the margin off each block that the save writes without it, such as one with `''` still open. */
function hideDropped(doc: Node): DecorationSet {
  const known = hidden.get(doc);
  if (known) return known;
  const off: Decoration[] = [];
  let kept: number[] | undefined;
  doc.forEach((node, pos, index) => {
    // An empty line is not saved at all. It keeps its margin, for the words to come.
    if (!node.attrs.indent || (node.isTextblock && !node.textContent.trim())) return;
    if ((kept ??= keptIn(doc))[index]) return;
    off.push(Decoration.node(pos, pos + node.nodeSize, { class: "ml-0! w-full!" }));
  });
  const set = DecorationSet.create(doc, off);
  hidden.set(doc, set);
  return set;
}

/**
 * Moves the indent of the top-level blocks that the selection touches by `by` levels, but only where the saved text
 * keeps the new level. False when there is nothing to move, so that the key does what it does otherwise.
 */
function shiftIndent({ state, view }: Editor, by: 1 | -1): boolean {
  const { $from, from, to } = state.selection;
  for (let depth = $from.sharedDepth(to); depth > 0; depth--) {
    if (OWN_TAB.has($from.node(depth).type.name)) return false;
  }
  const tr = state.tr;
  const off = by < 0 ? hideDropped(state.doc) : undefined;
  state.doc.forEach((node, pos) => {
    const level = Number(node.attrs.indent) + by; // NaN on a block that has no indent.
    if (off?.find(pos, pos + node.nodeSize).some(({ from }) => from === pos)) return;
    if (pos < to && pos + node.nodeSize > from && level >= 0 && level <= 6) tr.setNodeAttribute(pos, "indent", level);
  });
  if (!tr.docChanged) return false;
  let before: number[] | undefined;
  // Once to take back the levels that the save would drop, and once more to check what is left.
  for (let pass = 0; pass < 2; pass++) {
    const kept = keptIn(tr.doc);
    let dropped = false;
    tr.doc.forEach((node, pos, index) => {
      const level = Number(node.attrs.indent ?? 0);
      // An empty block is not saved at all, so a smaller margin on it loses nothing.
      if (kept[index] === level || (by < 0 && node.isTextblock && !node.content.size)) return;
      const old = Number(state.doc.child(index).attrs.indent ?? 0);
      if (level === old && kept[index] >= (before ??= keptIn(state.doc))[index]) return;
      dropped = true;
      if (level !== old) tr.setNodeAttribute(pos, "indent", old);
    });
    if (!dropped) {
      if (by < 0 && tr.doc.eq(state.doc)) return false;
      // A step drops the marks set for the next letter, such as italic switched off.
      view.dispatch(tr.setStoredMarks(state.storedMarks).scrollIntoView());
      return true;
    }
  }
  return by > 0;
}

const indentAttribute = (types: string[], style: (margin: string) => string) => ({
  types,
  attributes: {
    indent: {
      default: 0,
      parseHTML: (element: HTMLElement) => {
        const level = Number(/^(\d+)rem$/.exec(element.style.marginLeft)?.[1] ?? 0) / 2;
        return Number.isInteger(level) && level <= 6 ? level : 0;
      },
      renderHTML: ({ indent }: { indent?: number }) => (indent ? { style: style(`${indent * 2}rem`) } : {}),
    },
  },
});

/** The indent level of a top-level block, saved as `@@margin-left:…;`. */
export const Indent = Extension.create({
  name: "indent",
  addGlobalAttributes() {
    return [
      indentAttribute(
        INDENT_TYPES.filter((type) => type !== "table"),
        (margin) => `margin-left: ${margin}`,
      ),
      // A table takes the full width, so the margin would push it out of the note.
      indentAttribute(["table"], (margin) => `margin-left: ${margin}; width: calc(100% - ${margin})`),
    ];
  },
  // The keys of lists, tables and menus come first: they are either added after this one or left alone above.
  addKeyboardShortcuts() {
    const cursor = () => {
      const { $from, empty } = this.editor.state.selection;
      return empty ? $from : undefined;
    };
    return {
      Tab: () => shiftIndent(this.editor, 1),
      "Shift-Tab": () => shiftIndent(this.editor, -1),
      Enter: () => {
        const at = cursor();
        const emptyLine = at?.depth === 1 && at.parent.type.name === "paragraph" && !at.parent.content.size;
        return emptyLine && shiftIndent(this.editor, -1);
      },
      // At the very start of a top-level block, where the position equals its depth.
      Backspace: () => {
        const at = cursor();
        return !!at?.depth && at.pos - at.before(1) === at.depth && shiftIndent(this.editor, -1);
      },
    };
  },
  // A block that turns into a quote or a heading keeps its level. One that moves into another block loses it.
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: { decorations: (state) => hideDropped(state.doc) },
        appendTransaction: (transactions, oldState, state) => {
          if (!transactions.some((transaction) => transaction.docChanged)) return undefined;
          const tr = state.tr;
          if (oldState.doc.childCount === state.doc.childCount) {
            state.doc.forEach((node, pos, index) => {
              const old = oldState.doc.child(index);
              // A divider has no text to tell that it was turned from the block now gone, not moved here.
              const turned = old.type !== node.type && !node.isLeaf && old.textContent.endsWith(node.textContent);
              if (turned && old.attrs.indent && node.attrs.indent === 0) {
                tr.setNodeAttribute(pos, "indent", old.attrs.indent);
              }
            });
          }
          const { doc } = tr;
          doc.descendants((node, pos, parent) => {
            if (parent !== doc && node.attrs.indent) tr.setNodeAttribute(pos, "indent", 0);
          });
          return tr.docChanged ? tr : undefined;
        },
      }),
    ];
  },
});
