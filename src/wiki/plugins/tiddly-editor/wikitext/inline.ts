import { textNode, type WikiNodeJSON } from "./types";

// Single-pass tokenizer: marks do not nest during parsing (each matched span gets
// at most one mark), which matches the common case and keeps round-tripping simple.
// Toolbar-driven edits can still combine multiple marks on one text node; serializeInline
// below handles that by nesting delimiters in a fixed order.
const INLINE_RE =
  /\[img\[([^\]]*)\]\]|\[\[([^\]]*)\]\]|`([^`]+)`|''([^']+?)''|\/\/([^/]+?)\/\/|__([^_]+?)__|~~([^~]+?)~~|\^\^([^^]+?)\^\^|,,([^,]+?),,|@@([^@]+?)@@|(<br\s*\/?>)/g;

function imageNode(inner: string): WikiNodeJSON {
  const sepIndex = inner.indexOf("|");
  const alt = sepIndex === -1 ? "" : inner.slice(0, sepIndex);
  const src = sepIndex === -1 ? inner : inner.slice(sepIndex + 1);
  return { type: "image", attrs: { src, alt } };
}

function linkTextNode(inner: string): WikiNodeJSON {
  const sepIndex = inner.indexOf("|");
  const label = sepIndex === -1 ? inner : inner.slice(0, sepIndex);
  const target = sepIndex === -1 ? inner : inner.slice(sepIndex + 1);
  return textNode(label, [{ type: "link", attrs: { href: target } }]);
}

export function parseInline(text: string): WikiNodeJSON[] {
  const nodes: WikiNodeJSON[] = [];
  let lastIndex = 0;
  INLINE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_RE.exec(text))) {
    if (match.index > lastIndex) {
      nodes.push(textNode(text.slice(lastIndex, match.index)));
    }
    const [, image, link, code, bold, italic, underline, strike, sup, sub, highlight, br] = match;
    if (image !== undefined) nodes.push(imageNode(image));
    else if (link !== undefined) nodes.push(linkTextNode(link));
    else if (code !== undefined) nodes.push(textNode(code, [{ type: "code" }]));
    else if (bold !== undefined) nodes.push(textNode(bold, [{ type: "bold" }]));
    else if (italic !== undefined) nodes.push(textNode(italic, [{ type: "italic" }]));
    else if (underline !== undefined) nodes.push(textNode(underline, [{ type: "underline" }]));
    else if (strike !== undefined) nodes.push(textNode(strike, [{ type: "strike" }]));
    else if (sup !== undefined) nodes.push(textNode(sup, [{ type: "superscript" }]));
    else if (sub !== undefined) nodes.push(textNode(sub, [{ type: "subscript" }]));
    else if (highlight !== undefined) nodes.push(textNode(highlight, [{ type: "highlight" }]));
    else if (br !== undefined) nodes.push({ type: "hardBreak" });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) nodes.push(textNode(text.slice(lastIndex)));
  return nodes.length > 0 ? nodes : [];
}

// Innermost-first wrap order for text nodes carrying more than one mark.
const MARK_DELIMITERS: Record<string, [string, string]> = {
  code: ["`", "`"],
  bold: ["''", "''"],
  italic: ["//", "//"],
  underline: ["__", "__"],
  strike: ["~~", "~~"],
  superscript: ["^^", "^^"],
  subscript: [",,", ",,"],
  highlight: ["@@", "@@"],
};
const MARK_ORDER = ["code", "bold", "italic", "underline", "strike", "superscript", "subscript", "highlight", "link"];

export function serializeInline(nodes: WikiNodeJSON[] | undefined): string {
  if (!nodes) return "";
  return nodes
    .map((node) => {
      if (node.type === "image") {
        const attrs = node.attrs ?? {};
        const alt = String(attrs.alt ?? "");
        const src = String(attrs.src ?? "");
        return `[img[${alt ? `${alt}|${src}` : src}]]`;
      }
      if (node.type === "hardBreak") return "<br>";
      if (node.type !== "text") return "";
      let text = node.text ?? "";
      const marks = [...(node.marks ?? [])].sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
      for (const mark of marks) {
        if (mark.type === "link") {
          const href = String(mark.attrs?.href ?? "");
          text = href && href !== text ? `[[${text}|${href}]]` : `[[${text}]]`;
          continue;
        }
        const delimiter = MARK_DELIMITERS[mark.type];
        if (delimiter) text = `${delimiter[0]}${text}${delimiter[1]}`;
      }
      return text;
    })
    .join("");
}
