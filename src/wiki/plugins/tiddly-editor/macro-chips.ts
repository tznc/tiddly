/**
 * A macro call inside a line of a wikitext note, such as `Version <<version>>`, is text in the editor.
 * It is drawn in place of its source, which comes back while the cursor is in it. Only decorations change.
 */
import { Extension } from "@tiptap/core";
import type { Node as DocNode } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { ContextType } from "react";

import { isMacroCall, type ParseNode } from "./wikitext/roundTrip";
import { pressedControl } from "./wikitext/useBlockFocus";
import { drawWikitext, type PreviewHost } from "./wikitext/WikitextPreview";

declare const $tw: {
  wiki: { parseText(type: string, text: string, options: { parseAsInline: boolean }): { tree: ParseNode[] } };
};

type Call = { start: number; end: number };

// The editor keeps the node of a text until the text changes.
const known = new WeakMap<DocNode, Call[]>();

/** The macro calls in a text node, as TiddlyWiki reads them. */
function callsIn(node: DocNode): Call[] {
  let calls = known.get(node);
  if (calls) return calls;
  const text = node.text!;
  const find = (nodes: ParseNode[] = []): Call[] =>
    nodes.flatMap((parsed) =>
      isMacroCall(parsed, text) ? [{ start: Number(parsed.start), end: Number(parsed.end) }] : find(parsed.children),
    );
  calls = find($tw.wiki.parseText("text/vnd.tiddlywiki", text, { parseAsInline: true }).tree);
  known.set(node, calls);
  return calls;
}

const VISIBLE = "img, svg, canvas, video, audio, iframe, input, textarea, select, button, hr";

export const createMacroChips = (title: string, host: ContextType<typeof PreviewHost>) => {
  const stops = new WeakMap<Node, () => void>();

  const chip = (source: string) => (view: EditorView, getPos: () => number | undefined) => {
    const element = document.createElement("span");
    element.className = "tiddly-macro-chip cursor-text rounded-[4px] hover:bg-foreground/5";
    element.contentEditable = "false";
    // Its fields and buttons take their own presses.
    element.setAttribute("data-block", "macroChip");
    stops.set(element, drawWikitext(element, source, { inline: true, title, host }));
    // With nothing to see there would be nothing to click.
    if (!element.textContent!.trim() && !element.querySelector(VISIBLE)) {
      element.textContent = source;
      element.classList.add("text-muted-foreground");
    }
    element.addEventListener("mousedown", (event) => {
      const pos = getPos();
      if (!view.editable || event.button !== 0 || pos === undefined || pressedControl(event)) return;
      event.preventDefault();
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 2)));
      view.focus();
    });
    return element;
  };

  return Extension.create({
    name: "macroChips",
    addProseMirrorPlugins() {
      const decorations = (doc: DocNode, from: number, to: number) => {
        const found: Decoration[] = [];
        doc.descendants((node, pos, parent) => {
          if (!node.isText || !node.text!.includes("<<")) return;
          if (parent?.type.spec.code || node.marks.some((mark) => mark.type.name === "code")) return;
          for (const call of callsIn(node)) {
            const start = pos + call.start;
            const end = pos + call.end;
            if (this.editor.isFocused && from <= end && to >= start) continue;
            const source = node.text!.slice(call.start, call.end);
            found.push(
              Decoration.inline(start, end, { style: "display:none" }),
              Decoration.widget(start, chip(source), {
                key: source,
                side: -1,
                ignoreSelection: true,
                stopEvent: (event) => Boolean(pressedControl(event)),
                destroy: (element) => stops.get(element)?.(),
              }),
            );
          }
        });
        return DecorationSet.create(doc, found);
      };
      return [
        new Plugin({
          props: { decorations: ({ doc, selection }) => decorations(doc, selection.from, selection.to) },
        }),
      ];
    },
  });
};
