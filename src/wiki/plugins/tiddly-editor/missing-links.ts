/** Marks links to a note that does not exist. A decoration, so the saved text does not change. */
import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { linkedTitle } from "./link-popover";

declare const $tw: {
  wiki: {
    /** Also finds a shadow tiddler. */
    getTiddler(title: string): unknown;
    addEventListener(type: "change", listener: () => void): void;
    removeEventListener(type: "change", listener: () => void): void;
  };
};

const missingLinks = (markdown: boolean) =>
  new Plugin({
    props: {
      decorations: ({ doc }) => {
        const marks: Decoration[] = [];
        doc.descendants((node, pos) => {
          const href = node.marks.find((mark) => mark.type.name === "link")?.attrs.href;
          const title = href && linkedTitle(href, markdown);
          if (title && !$tw.wiki.getTiddler(title)) {
            marks.push(Decoration.inline(pos, pos + node.nodeSize, { class: "tiddly-missing-link" }));
          }
        });
        return DecorationSet.create(doc, marks);
      },
    },
    view: (view) => {
      // Draws the marks again: a note was added, renamed or deleted.
      const redraw = () => view.updateState(view.state);
      $tw.wiki.addEventListener("change", redraw);
      return { destroy: () => $tw.wiki.removeEventListener("change", redraw) };
    },
  });

export const createMissingLinks = (markdown: boolean) =>
  Extension.create({
    name: "missingLinks",
    // Only a running wiki can say which notes exist.
    addProseMirrorPlugins: () =>
      typeof $tw !== "undefined" && "addEventListener" in $tw.wiki ? [missingLinks(markdown)] : [],
  });
