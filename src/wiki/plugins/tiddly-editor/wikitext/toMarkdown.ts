// Wikitext → Markdown for storing notes as `.md` files. Reuses the rich editor's wikitext
// parser, refuses anything without a plain-Markdown equivalent, and (in
// `markdownStorageFields`) accepts a conversion only when TiddlyWiki renders both versions
// to the same HTML, so a converted note never looks different.
import { parseWikitextToDoc } from "./parseWikitext";
import { writeCodes, type WikiNodeJSON } from "./types";

export const MARKDOWN_TYPE = "text/x-markdown";
const WIKITEXT_TYPE = "text/vnd.tiddlywiki";

export type RenderText = (text: string, type: string) => string;

// Wikitext-only constructs. The editor parser leaves some of them as plain text, and
// TiddlyWiki's Markdown plugin would still run them, but other Markdown tools would not.
const WIKITEXT_ONLY_RE = /\{\{|\}\}|<<|>>|<\$|<\/?[A-Za-z!]|\[ext\[|@@|^\s*\\[a-z]/m;
const BLOCK_TYPES = new Set([
  "paragraph",
  "heading",
  "bulletList",
  "taskList",
  "orderedList",
  "listItem",
  "codeBlock",
  "horizontalRule",
  "table",
]);
const MARK_TYPES = new Set(["bold", "italic", "strike", "code", "link", "entity"]);
const URL_RE = /(?:file|https?|mailto|ftp):[^\s<>{}[\]`|"\\^]+/g;

class Unsupported extends Error {}

const escapeText = (text: string): string => text.replace(/[\\`*_[\]<>~|]/g, "\\$&");

function inlineText(text: string): string {
  let result = "";
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    result += escapeText(text.slice(last, match.index)) + `<${match[0]}>`;
    last = match.index! + match[0].length;
  }
  return result + escapeText(text.slice(last));
}

function inline(nodes: WikiNodeJSON[] = []): string {
  return nodes
    .map((node) => {
      if (node.type === "image") {
        if (node.attrs?.alt) throw new Unsupported();
        return `![](${String(node.attrs?.src ?? "")})`;
      }
      if (node.type === "softBreak") return "\n";
      if (node.type !== "text") throw new Unsupported();
      const marks = node.marks ?? [];
      if (marks.some((mark) => !MARK_TYPES.has(mark.type))) throw new Unsupported();
      const raw = node.text ?? "";
      const has = (type: string) => marks.some((mark) => mark.type === type);
      const entity = marks.find((mark) => mark.type === "entity");
      let text = has("code") ? `\`${raw}\`` : entity ? writeCodes(raw, entity) : inlineText(raw);
      if (has("strike")) text = `~~${text}~~`;
      if (has("italic")) text = `*${text}*`;
      if (has("bold")) text = `**${text}**`;
      const link = marks.find((mark) => mark.type === "link");
      if (link) {
        const href = String(link.attrs?.href ?? "");
        if (/^[a-z]+:/i.test(href)) text = `[${text}](${href})`;
        // Markdown drops spaces at the end of an address.
        else text = `[${text}](<#${href.replace(/\s+$/, encodeURIComponent)}>)`;
      }
      return text;
    })
    .join("");
}

// A line that would otherwise start a Markdown block (heading, quote, list) is escaped.
// The backslash of a numbered line goes after the number: one before a digit is no escape.
const escapeLineStart = (text: string): string => text.replace(/^(\d+(?=[.)]\s)|(?=#|>|[-+]\s))/gm, "$1\\");

function list(node: WikiNodeJSON, indent: string): string[] {
  // The Markdown editor cannot hold tasks and bullets in one list, or a task with no text.
  if (node.attrs?.joined) throw new Unsupported();
  const marker = node.type === "orderedList" ? "1. " : "- ";
  const lines: string[] = [];
  for (const item of node.content ?? []) {
    const [first, ...rest] = item.content ?? [];
    if (!["listItem", "taskItem"].includes(item.type) || first?.type !== "paragraph") throw new Unsupported();
    if (item.type === "taskItem" && !first.content?.length) throw new Unsupported();
    const task = item.type === "taskItem" ? (item.attrs?.checked ? "[x] " : "[ ] ") : "";
    lines.push(`${indent}${marker}${task}${inline(first.content)}`);
    for (const child of rest) {
      if (!["bulletList", "orderedList", "taskList"].includes(child.type)) throw new Unsupported();
      lines.push(...list(child, indent + " ".repeat(marker.length)));
    }
  }
  return lines;
}

function table(node: WikiNodeJSON): string {
  const rows = (node.content ?? []).map((row) => {
    if (row.attrs?.rowType) throw new Unsupported();
    return row.content ?? [];
  });
  // A line break is `<br>` in both formats. Text already has its `|` escaped; a code span does not.
  const cellText = (cell: WikiNodeJSON) => {
    const lines: WikiNodeJSON[][] = [];
    for (const paragraph of cell.content ?? []) {
      if (paragraph.type !== "paragraph") throw new Unsupported();
      lines.push([]);
      for (const part of paragraph.content ?? []) {
        if (part.type === "hardBreak") lines.push([]);
        else lines.at(-1)!.push(part);
      }
    }
    return lines.map((line) => inline(line).replace(/(?<!\\)\|/g, "\\|")).join("<br>");
  };
  const [header, ...body] = rows;
  if (!header?.every((cell) => cell.type === "tableHeader")) throw new Unsupported();
  if (body.some((row) => row.some((cell) => cell.type !== "tableCell") || row.length !== header.length)) {
    throw new Unsupported();
  }
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [
    line(header.map(cellText)),
    line(header.map(() => "---")),
    ...body.map((row) => line(row.map(cellText))),
  ].join("\n");
}

function block(node: WikiNodeJSON): string {
  if (!BLOCK_TYPES.has(node.type)) throw new Unsupported();
  switch (node.type) {
    case "paragraph":
      return escapeLineStart(inline(node.content));
    case "heading":
      return `${"#".repeat(Number(node.attrs?.level ?? 1))} ${inline(node.content)}`;
    case "codeBlock": {
      const code = node.content?.map((child) => child.text ?? "").join("") ?? "";
      return `\`\`\`${String(node.attrs?.language ?? "")}\n${code}\n\`\`\``;
    }
    case "horizontalRule":
      return "---";
    case "table":
      return table(node);
    default:
      return list(node, "").join("\n");
  }
}

/** Markdown for `text`, or null when the wikitext uses anything Markdown cannot express. */
export function wikitextToMarkdown(text: string): string | null {
  // `<br>` is the one tag both formats read. Outside a table it stays unsupported: the parser makes it a break node.
  if (WIKITEXT_ONLY_RE.test(text.replaceAll("<br>", ""))) return null;
  try {
    return parseWikitextToDoc(text)
      .content.map(block)
      .filter((chunk) => chunk !== "")
      .join("\n\n");
  } catch (error) {
    if (error instanceof Unsupported) return null;
    throw error;
  }
}

/** Rendered HTML with cosmetic differences between the two parsers removed. */
export function normalizeRenderedHtml(html: string): string {
  return html
    .replace(/^\s*<div class="markdown">([\s\S]*)<\/div>\s*$/, "$1")
    .replace(/\s+class="[^"]*"/g, "")
    .replace(/<\/?(thead|tbody)>/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*(<[^>]+>)\s*/g, "$1")
    .trim();
}

/**
 * The fields to store for a tiddler saved while Markdown storage is on: the same fields with
 * Markdown text and type, or null to keep it as it is (system, plugin and draft tiddlers,
 * non-wikitext types, and wikitext that has no Markdown equivalent that renders the same).
 */
export function markdownStorageFields(
  title: string,
  fields: Record<string, string>,
  render: RenderText,
): Record<string, string> | null {
  const type = fields.type || WIKITEXT_TYPE;
  if (type !== WIKITEXT_TYPE || title.startsWith("$:/") || fields["plugin-type"] || fields["draft.of"] !== undefined) {
    return null;
  }
  const text = fields.text ?? "";
  const markdown = wikitextToMarkdown(text);
  if (markdown === null) return null;
  const same =
    normalizeRenderedHtml(render(markdown, MARKDOWN_TYPE)) === normalizeRenderedHtml(render(text, WIKITEXT_TYPE));
  return same ? { ...fields, text: markdown, type: MARKDOWN_TYPE } : null;
}
