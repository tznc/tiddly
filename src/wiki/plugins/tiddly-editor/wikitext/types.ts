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

export const srsMarkerSource = (attrs: Record<string, unknown> = {}): string =>
  `${String(attrs.space)}<!--srs:${String(attrs.id)}-->`;
