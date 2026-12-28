/** The words of wikitext or Markdown on one line, without the marks. For previews, not for rendering. */
export function toPlainSnippet(input: string): string {
  if (!input) return "";
  return (
    input
      .replace(/\\([\[\]])/g, "$1")
      // Comments, transclusions, macros.
      .replace(/<!--[\s\S]*?-->|\{\{\{[\s\S]*?\}\}\}|\{\{[^}]*\}\}|<<[^<>]*>>/g, " ")
      .replace(/\[img[^[\]]*\[[^\]]*\]\]/g, " ")
      // Images and links: Markdown, then [ext[label|url]], then [[label|title]].
      .replace(/!?\[((?:\\[\s\S]|[^[\]\\])*)\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\)/g, "$1")
      .replace(/\[ext\[([^|\]]*)(?:\|[^\]]*)?\]\]/g, "$1")
      .replace(/\[\[([^[\]]+?)\]\]/g, (_match, body: string) => body.split("|")[0].trim())
      // Widget and HTML tags; the text between them stays.
      .replace(/<\/?\$?[A-Za-z][\w.$-]*(?=[\s/>])(?:"[^"]*"|'[^']*'|[^<>"'])*>/g, " ")
      // Whole lines: pragmas, code fences, rules, quote blocks.
      .replace(/^[ \t]*(?:\\\w.*|```.*|(?:-{3,}|\*{3,}|_{3,})[ \t]*|<<<.*)$/gm, " ")
      // Line starts: headings, quotes, lists, definitions, task boxes.
      .replace(/^[ \t]*(?:(?:!+|>+|;|:)[ \t]*|(?:#+|\*+|-|\+|\d+[.)])[ \t]+)?(?:\[[ xX]\][ \t]+)?/gm, "")
      .replace(/(?<![\w*])(\*{1,3})(?=[^\s*])(.*?[^\s*])\1(?![\w*])/g, "$2")
      .replace(/(?<![\w_])(_{1,3})(?=[^\s_])(.*?[^\s_])\1(?![\w_])/g, "$2")
      .replace(/''|`|(?<!:)\/\/+|__+|~~+/g, "")
      // The codes that the Markdown editor saves for a space, or for a letter next to a mark.
      .replace(/&(?:#(\d{1,6})|nbsp);/g, (_match, code?: string) => (code ? String.fromCodePoint(+code) : " "))
      .replace(/\s+/g, " ")
      .trim()
  );
}

const DRAWING_TYPE = "application/vnd.excalidraw+json";
const MARKUP_TYPES = ["", "text/vnd.tiddlywiki", "text/x-markdown", "text/markdown", "text/html"];

/** What a preview of a note shows: its words, or its kind when its text is data. */
export function notePreview(fields: { type?: unknown; text?: unknown }): string {
  const type = String(fields.type ?? "");
  if (type === "application/pdf") return "PDF";
  if (type === DRAWING_TYPE) return "Drawing";
  if (type.startsWith("image/")) return "Image";
  if (type.startsWith("audio/")) return "Audio";
  if (type.startsWith("video/")) return "Video";
  // A preview needs only the start, and notes can be large.
  const text = typeof fields.text === "string" ? fields.text.slice(0, 10_000) : "";
  if (!MARKUP_TYPES.includes(type)) return text.replace(/\s+/g, " ").trim();
  const words = toPlainSnippet(text);
  return !words && text.includes("<$tiddly-bullets-outline") ? "Outline" : words;
}
