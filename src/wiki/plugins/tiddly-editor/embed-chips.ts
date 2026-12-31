/**
 * An embed inside a list, quote or table cell is saved as `{{Title}}` text, since an embed block
 * would be lost there. It is drawn as a chip with the note's name, and the source comes back
 * while the cursor is in it. Only decorations change.
 */
import { Extension } from "@tiptap/core";
import { type EditorState, Plugin, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

import { EXCALIDRAW_TYPE } from "../tiddly-excalidraw/excalidraw-core";
import { EMBED_RE } from "./wikitext/inline";

declare const $tw: { wiki: { getTiddler(title: string): { fields: Record<string, unknown> } | undefined } };

const CONTAINERS = new Set([
  "listItem",
  "taskItem",
  "blockquote",
  "quoteblock",
  "definitionTerm",
  "definitionItem",
  "tableCell",
  "tableHeader",
]);

const chip = (title: string, view: EditorView, from: number) => {
  // In a read-only note it is a link to the note it names.
  const element: HTMLElement = document.createElement(view.editable ? "span" : "a");
  if (!view.editable) element.setAttribute("href", title);
  element.className = "tiddly-embed-chip cursor-text rounded-[4px] bg-foreground/5 px-1 text-inherit! no-underline!";
  element.textContent = title;
  element.addEventListener("mousedown", (event) => {
    if (!view.editable) return;
    event.preventDefault();
    // A Mod+click opens the note, as on a link.
    if (event.ctrlKey || event.metaKey) return;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from + 2)));
    view.focus();
  });
  return element;
};

const decorations = ({ doc, selection }: EditorState, editable: boolean) => {
  const found: Decoration[] = [];
  doc.descendants((node, pos) => {
    // Resolving each position is slow in a long note, so only text that can hold an embed.
    if (!node.isText || !node.text?.includes("{{") || node.marks.some((mark) => mark.type.name === "code")) return;
    const $pos = doc.resolve(pos);
    const inside = Array.from({ length: $pos.depth }, (_, depth) => $pos.node(depth + 1).type);
    if (inside.some((type) => type.spec.code) || !inside.some((type) => CONTAINERS.has(type.name))) return;
    for (const match of node.text.matchAll(EMBED_RE)) {
      const title = match[1].trim();
      const from = pos + match.index;
      const to = from + match[0].length;
      if (editable && selection.from <= to && selection.to >= from) continue;
      const inCell = inside.some((type) => type.name === "tableCell" || type.name === "tableHeader");
      if (!inCell && $tw.wiki.getTiddler(title)?.fields.type === EXCALIDRAW_TYPE) continue;
      found.push(
        Decoration.inline(from, to, { style: "display:none" }),
        Decoration.widget(from, (view) => chip(title, view, from), {
          key: `${from}:${title}`,
          side: -1,
          ignoreSelection: true,
        }),
      );
    }
  });
  return DecorationSet.create(doc, found);
};

export const EmbedChips = Extension.create({
  name: "embedChips",
  addProseMirrorPlugins() {
    return [new Plugin({ props: { decorations: (state) => decorations(state, this.editor.isEditable) } })];
  },
});
