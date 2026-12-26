import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";

import { INDENT_TYPES } from "../types";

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
  // A block that turns into a quote or a heading keeps its level. One that moves into another block loses it.
  addProseMirrorPlugins() {
    return [
      new Plugin({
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
