import { htmlEntities } from "tiddlywiki/core/modules/config.js";

// Minimal structural typing for Tiptap/ProseMirror JSON docs, kept local to this
// module so the parser/serializer don't need to depend on @tiptap/core's types.
export interface WikiNodeJSON {
  type: string;
  attrs?: Record<string, unknown>;
  content?: WikiNodeJSON[];
  text?: string;
  marks?: WikiMarkJSON[];
}

export interface WikiMarkJSON {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface WikiDocJSON {
  type: "doc";
  content: WikiNodeJSON[];
}

/** The blocks that can be indented. TiddlyWiki shows no margin on a code block, and lists indent by nesting. */
export const INDENT_TYPES = ["paragraph", "heading", "blockquote", "quoteblock", "table", "horizontalRule"];

export const indentOf = (node?: WikiNodeJSON): number => Number(node?.attrs?.indent ?? 0);

export function paragraph(content: WikiNodeJSON[] = []): WikiNodeJSON {
  return { type: "paragraph", content };
}

export function textNode(text: string, marks?: WikiMarkJSON[]): WikiNodeJSON {
  return marks && marks.length > 0 ? { type: "text", text, marks } : { type: "text", text };
}

/**
 * A character that a note holds as a code, such as `&lt;`, with any more of the same code after it. The table parser
 * reads `&#124;` itself.
 */
export const CODES_RE = String.raw`(?<entity>(?!&#124;)&#?[a-zA-Z0-9]{2,8};)\k<entity>*`;

/** The character of a code, or null when TiddlyWiki has none or it cannot be seen, so that its code must stay in view. */
export function readCode(code: string): string | null {
  const [, hex, decimal, name] = /^&(?:#[xX]([\da-fA-F]+)|#(\d+)|(\w+));$/.exec(code) ?? [];
  const point = hex
    ? parseInt(hex, 16)
    : decimal
      ? Number(decimal)
      : Object.hasOwn(htmlEntities, name) && htmlEntities[name];
  if (!point || point > 0x10ffff) return null;
  const character = String.fromCodePoint(point);
  return /[\p{C}\p{Zl}\p{Zp}]/u.test(character) ? null : character;
}

/** `text` with the character of the `entity` mark as its code again. Text typed between two of them has the mark too. */
export function writeCodes(text: string, mark: WikiMarkJSON): string {
  const code = String(mark.attrs?.code);
  return text.replaceAll(readCode(code) ?? code, code);
}

export const srsMarkerSource = (attrs: Record<string, unknown> = {}): string =>
  `${String(attrs.space)}<!--srs:${String(attrs.id)}-->`;
