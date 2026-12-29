// How the rich editor of a Markdown note writes its links and pictures.
import Link from "@tiptap/extension-link";
import type { Mark } from "@tiptap/pm/model";
import { defaultMarkdownSerializer } from "prosemirror-markdown";

import { NoteImage } from "./note-image";
import { keepDescription, SCHEME } from "./note-links";

interface MarkdownParser {
  normalizeLink(url: string): string;
  core: { ruler: { getRules(chain: string): unknown[]; push(name: string, rule: typeof keepDescription): void } };
}

const spelled = new WeakSet<MarkdownParser>();

/**
 * Reads a note's name as the source spells it, where markdown-it would percent-encode it. An address with a
 * control character is encoded: a browser drops some, and would run `java<TAB>script:`.
 */
const keepSpelling = (md: MarkdownParser): void => {
  // tiptap-markdown runs setup on every parse; wrap once.
  if (spelled.has(md)) return;
  spelled.add(md);
  const encode = md.normalizeLink;
  md.normalizeLink = (url) => (SCHEME.test(url) || /\p{Cc}/u.test(url) ? encode(url) : url);
};

/** An address in `<…>` if it has a space. A bare "|" would split a table cell. */
const written = (address: string, title?: string | null): string => {
  const whole = address.replace(/[|\p{Cc}]/gu, encodeURIComponent);
  const target = /\s/.test(whole) ? `<${whole.replace(/[<>]/g, "\\$&")}>` : whole.replace(/[()"]/g, "\\$&");
  return title ? `${target} "${title.replace(/"/g, '\\"')}"` : target;
};

const link = defaultMarkdownSerializer.marks.link;
type Close = Exclude<typeof link.close, string>;

export const NoteLink = Link.extend({
  addStorage: () => ({
    markdown: {
      serialize: {
        ...link,
        close(...[state, mark, parent, index]: Parameters<Close>) {
          const close = (link.close as Close)(state, mark, parent, index);
          const { href, title } = (mark as Mark).attrs;
          return close.startsWith("](") ? `](${written(String(href), title)})` : close;
        },
      },
      parse: { setup: keepSpelling },
    },
  }),
});

export const MarkdownImage = NoteImage.extend({
  addStorage: () => ({
    markdown: {
      serialize(
        state: { esc(text: string): string; write(text: string): void },
        node: { attrs: { src: string; alt?: string; title?: string } },
      ) {
        const { src, alt, title } = node.attrs;
        state.write(`![${state.esc(alt || "")}](${written(src, title)})`);
      },
      parse: {
        setup: ({ core }: MarkdownParser) => {
          // tiptap-markdown runs setup on every parse; register once.
          if (!core.ruler.getRules("").includes(keepDescription)) {
            core.ruler.push("tiddly_image_description", keepDescription);
          }
        },
      },
    },
  }),
});
