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

export function paragraph(content: WikiNodeJSON[] = []): WikiNodeJSON {
  return { type: "paragraph", content };
}

export function textNode(text: string, marks?: WikiMarkJSON[]): WikiNodeJSON {
  return marks && marks.length > 0 ? { type: "text", text, marks } : { type: "text", text };
}
