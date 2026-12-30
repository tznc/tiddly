/** Makes a link of `[[Note]]` or `[[text|Note]]` when its last bracket is typed. */
import { Extension, InputRule } from "@tiptap/core";

import { addressFor, targetTitle } from "./note-links";

// Not `![[Note]]`, an embed.
const TYPED = /(?<!!)\[\[([^[\]|\n]*[^[\]|\s])(?:\|([^[\]|\n]*[^[\]|\s]))?\]\]$/;

/** In Markdown only `#Title` opens a note that does not exist yet. */
const markdownAddress = (target: string) =>
  targetTitle(target) === undefined ? target : addressFor("#", target, false);

export const createTypedLinks = (markdown: boolean) =>
  Extension.create({
    name: "typedLinks",
    addInputRules() {
      const { schema } = this.editor;
      return [
        new InputRule({
          find: TYPED,
          handler: ({ state: { tr, doc }, range: { from, to }, match: [, text, target = text] }) => {
            const before = doc.textBetween(doc.resolve(from).start(), from, undefined, " ");
            // Code whose last "`" is still to come.
            if (before.split("`").length % 2 === 0) return null;
            const link = schema.marks.link.create({ href: markdown ? markdownAddress(target) : target });
            tr.replaceWith(from, to, schema.text(text, link.addToSet(doc.resolve(to).marks())));
            // What is typed next is not part of the link.
            tr.removeStoredMark(link);
          },
        }),
      ];
    },
  });
