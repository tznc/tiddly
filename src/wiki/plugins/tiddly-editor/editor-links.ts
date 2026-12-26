// Links and pictures in the rich editor.
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import type { NodeViewRenderer } from "@tiptap/core";
import type { Mark } from "@tiptap/pm/model";
import { defaultMarkdownSerializer } from "prosemirror-markdown";

import { keepDescription, linkedNote } from "./note-links";

declare const $tw: {
  wiki: {
    tiddlerExists(title: string): boolean;
    makeWidget(tree: object, options: object): { render(parent: Element, next: null): void };
    addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
    removeEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
  };
};

interface Ruler {
  getRules(chain: string): unknown[];
  push(name: string, rule: typeof keepDescription): void;
}

const noteAt = (target: string) => (typeof $tw === "undefined" ? undefined : linkedNote($tw.wiki, target));
const encodeSpaces = (target: string) => target.replace(/\s/g, (space) => encodeURIComponent(space));

const link = defaultMarkdownSerializer.marks.link;
type Close = Exclude<typeof link.close, string>;

/** Writes `[label](<#Title>)` for a note, and no bare space, which would turn the link into text. */
export const NoteLink = Link.extend({
  addStorage: () => ({
    markdown: {
      serialize: {
        ...link,
        close(...[state, mark, parent, index]: Parameters<Close>) {
          const written = (link.close as Close)(state, mark, parent, index);
          if (!written.startsWith("](")) return written;
          const { href, title } = (mark as Mark).attrs;
          const note = noteAt(String(href));
          const target = note
            ? `<#${note.replace(/[\\<>]/g, "\\$&")}>`
            : encodeSpaces(String(href)).replace(/[()"]/g, "\\$&");
          return `](${target}${title ? ` "${String(title).replace(/"/g, '\\"')}"` : ""})`;
        },
      },
      parse: {},
    },
  }),
});

/** Draws the picture of the image note that `noteOf` finds for the address; the document keeps the address as written. */
const pictureView =
  (noteOf: (src: string) => string | undefined): NodeViewRenderer =>
  ({ node, HTMLAttributes }) => {
    const dom = document.createElement("img");
    for (const [key, value] of Object.entries(HTMLAttributes)) if (value != null) dom.setAttribute(key, value);
    const note = noteOf(String(node.attrs.src));
    if (!note) return { dom };
    const show = () => {
      // TiddlyWiki's image widget, which also asks for a picture that is not loaded yet.
      const holder = document.createElement("div");
      const source = { type: "string", value: note };
      $tw.wiki.makeWidget({ tree: [{ type: "image", attributes: { source } }] }, { document }).render(holder, null);
      const src = holder.querySelector("img")?.getAttribute("src");
      if (src) dom.setAttribute("src", src);
    };
    const changed = (changes: Record<string, unknown>) => void (changes[note] && show());
    $tw.wiki.addEventListener("change", changed);
    show();
    return { dom, destroy: () => $tw.wiki.removeEventListener("change", changed) };
  };

/** The picture in a wikitext note, where `[img[...]]` names a note by its exact title. */
export const WikitextImage = Image.extend({
  addNodeView: () => pictureView((src) => ($tw.wiki.tiddlerExists(src.trim()) ? src.trim() : undefined)),
});

/** The picture in a Markdown note. */
export const NoteImage = Image.extend({
  addStorage: () => ({
    markdown: {
      serialize(
        state: { esc(text: string): string; write(text: string): void },
        node: { attrs: { src: string; alt?: string; title?: string } },
      ) {
        const { src, alt, title } = node.attrs;
        const quoted = title ? ` "${title.replace(/"/g, '\\"')}"` : "";
        state.write(`![${state.esc(alt || "")}](${encodeSpaces(src).replace(/[()]/g, "\\$&")}${quoted})`);
      },
      parse: {
        setup: (md: { core: { ruler: Ruler } }) => {
          // tiptap-markdown runs setup on every parse; register once.
          if (md.core.ruler.getRules("").includes(keepDescription)) return;
          md.core.ruler.push("tiddly_image_description", keepDescription);
        },
      },
    },
  }),
  addNodeView: () => pictureView(noteAt),
});
