import { textNode, type WikiMarkJSON, type WikiNodeJSON } from "./types";

const DELIMITERS: Record<string, string> = {
  bold: "''",
  italic: "//",
  underline: "__",
  strike: "~~",
  superscript: "^^",
  subscript: ",,",
  highlight: "@@",
};
const MARK_BY_DELIMITER = new Map(Object.entries(DELIMITERS).map(([type, delimiter]) => [delimiter, type]));

// Addresses and system tiddler names are links without brackets. TiddlyWiki's rules let them run on into a `//` or
// `__` right after them. A web address ends at a `/` or after a word character; `~` in front stops the link.
const WEB = String.raw`(?:file|https?|mailto|ftp|irc|news|data|skype):[^\s<>{}\[\]\x60|"\\^]+`;
const SYSTEM = String.raw`\$:\/[\wÀ-ÖØ-öø-ÿŐőŰű\/.-]+`;
const ADDRESS = String.raw`(?:${WEB}(?:\/|\b)|${SYSTEM})`;
const ADDRESS_RE = new RegExp(ADDRESS);
/** A web address that would run on into an entity written right after it. */
export const ADDRESS_BEFORE_BAR_RE = new RegExp(`(${WEB})(?=\\|)`, "g");
const LAST_ADDRESS_RE = new RegExp(`(?:^|[^~])(${WEB}|${SYSTEM})$`);

// Everything TiddlyWiki reads whole, so that marks are never looked for inside. What has no group stays text.
const TOKEN_RE = new RegExp(
  [
    String.raw`\[img\[(?<image>[^\]]+)\]\]`,
    String.raw`\[\[(?!\]\])(?<label>[^|\n]+?)(?:\|(?<target>.*?))?\]\]`,
    "``(?!``)(?<wideCode>[^]+?)``",
    "`(?!`)(?<code>[^`]+)`",
    String.raw`(?<lineBreak><br\s*\/?>)`,
    `~?${ADDRESS}`,
    String.raw`\[ext\[[^]*?\]\]`,
    String.raw`\[img[^\[\]]*\[[^\]]+\]\]`,
    String.raw`<!--[^]*?-->`,
    String.raw`<<[^\s>"'=:][^]*?>>`,
    String.raw`<%[^]*?%>`,
    String.raw`<\/?[A-Za-z$][\w$.-]*(?:"[^"]*"|'[^']*'|[^"'>])*>`,
    String.raw`\{\{\{[^]*?\}\}[^}]*\}`,
    String.raw`\{\{[^{}]*\}\}`,
    String.raw`(?<delimiter>''|\/\/|__|~~|\^\^|,,|@@)`,
  ].join("|"),
  "g",
);
// What TiddlyWiki reads whole in a table cell, a `|` included. TOKEN_RE is looser: with it, `x<y|z>w` would be a tag
// that keeps the row from splitting. These follow TiddlyWiki's own rules: a tag name ends at a space, `/` or `>`.
const ATTRIBUTE_VALUE = [
  String.raw`"""[^]*?"""|"[^"]*"|'[^']*'|\[\[(?:[^\]]|\](?!\]))*\]\]`,
  String.raw`\{\{\{[^]+?\}\}\}|\{\{[^}]+\}\}|<<[^]*?>>|\x60[^\x60]*\x60`,
  String.raw`[^\/\s<>"'\x60=]+(?![^\/\s<>"'\x60=])`,
].join("|");
const ATTRIBUTES = String.raw`(?:\s*[^\/\s>"'\x60=]+(?![^\/\s>"'\x60=])(?:\s*=\s*(?:${ATTRIBUTE_VALUE}))?)*\s*`;
const CELL_TOKEN_RE = new RegExp(
  [
    String.raw`\[\[.*?\]\]`,
    String.raw`\[ext\[[^]*?\]\]`,
    String.raw`\[img${ATTRIBUTES}\[(?:[^|\]]*\|)?[^\]]+\]\]`,
    String.raw`(\x60\x60?)[^]*?\1`,
    String.raw`<!--[^]*?-->`,
    String.raw`<<[^\s>"'=:][^]*?>>`,
    String.raw`<%\s*if\s[^]*?%>`,
    String.raw`<\/?[A-Za-z0-9$.][\w$.-]*(?=[\s\/>])${ATTRIBUTES}\/?>`,
    String.raw`\{\{\{[^|]+?(?:\|[^|{}]+)?(?:\|\|[^|{}]+)?\}\}[^}]*\}`,
    String.raw`\{\{[^{}|]*(?:\|\|[^|{}]+)?(?:\|[^{}]+)?\}\}`,
    String.raw`\(\(\([^]+?\)\)\)|\(\([^()|]+?(?:\|\|[^)]*)?\)\)`,
  ].join("|"),
  "g",
);

/** `change` applied to the text between the links, code, macros and the like that TiddlyWiki reads whole in a cell. */
export function outsideTokens(text: string, change: (part: string) => string): string {
  let result = "";
  let last = 0;
  for (const match of text.matchAll(CELL_TOKEN_RE)) {
    result += change(text.slice(last, match.index)) + match[0];
    last = match.index + match[0].length;
  }
  return result + change(text.slice(last));
}

// `@@color:red; text@@` and `@@.class text@@`: the style is not text to look for marks in.
const HIGHLIGHT_STYLE_RE = /(?:[^.\s:]+:[^\r\n;]+;)*(?:\.\S+\s+)?/y;

const withMarks = (node: WikiNodeJSON, marks: WikiMarkJSON[]): WikiNodeJSON =>
  marks.length > 0 ? { ...node, marks } : node;

/** The node that a token stands for, or null when its source stays text. */
function tokenNode(groups: Record<string, string | undefined>, marks: WikiMarkJSON[]): WikiNodeJSON | null {
  const { image, label, target, code = groups.wideCode, lineBreak } = groups;
  if (image !== undefined) {
    const sepIndex = image.indexOf("|");
    const alt = sepIndex === -1 ? "" : image.slice(0, sepIndex);
    return withMarks({ type: "image", attrs: { src: image.slice(sepIndex + 1), alt } }, marks);
  }
  if (label !== undefined) return textNode(label, [...marks, { type: "link", attrs: { href: target || label } }]);
  if (code !== undefined) return textNode(code, [...marks, { type: "code" }]);
  if (lineBreak !== undefined) return withMarks({ type: "hardBreak" }, marks);
  return null;
}

function endOfStyle(text: string, from: number): number {
  HIGHLIGHT_STYLE_RE.lastIndex = from;
  HIGHLIGHT_STYLE_RE.exec(text);
  return HIGHLIGHT_STYLE_RE.lastIndex;
}

/**
 * Reads text up to `closer`, or to its end without one. As in TiddlyWiki, the next delimiter closes this mark or
 * opens another inside it. TiddlyWiki runs a mark that is never closed to the end of the note; here the result is
 * null and the delimiter stays text, so a save gives it back. `unclosed` remembers those, to read them only once.
 */
function readRun(
  text: string,
  from: number,
  closer: string | null,
  marks: WikiMarkJSON[],
  unclosed: Set<number>,
): { nodes: WikiNodeJSON[]; end: number } | null {
  const nodes: WikiNodeJSON[] = [];
  let textStart = from;
  let pos = closer === DELIMITERS.highlight ? endOfStyle(text, from) : from;
  const pushTextUpTo = (end: number) => {
    if (end > textStart) nodes.push(textNode(text.slice(textStart, end), marks));
  };
  for (;;) {
    TOKEN_RE.lastIndex = pos;
    const match = TOKEN_RE.exec(text);
    if (!match) break;
    const start = match.index;
    const { delimiter } = match.groups!;
    pos = start + match[0].length;
    if (delimiter !== undefined && delimiter === closer) {
      pushTextUpTo(start);
      return { nodes, end: pos };
    }
    let found: WikiNodeJSON[] = [];
    if (delimiter === undefined) {
      const node = tokenNode(match.groups!, marks);
      if (node) found = [node];
    } else if (!unclosed.has(start)) {
      const type = MARK_BY_DELIMITER.get(delimiter)!;
      const inner = marks.some((mark) => mark.type === type) ? marks : [...marks, { type }];
      const run = readRun(text, pos, delimiter, inner, unclosed);
      if (run) ({ nodes: found, end: pos } = run);
      else unclosed.add(start);
    }
    if (found.length === 0) continue;
    pushTextUpTo(start);
    nodes.push(...found);
    textStart = pos;
  }
  if (closer !== null) return null;
  pushTextUpTo(text.length);
  return { nodes, end: text.length };
}

export function parseInline(text: string): WikiNodeJSON[] {
  return readRun(text, 0, null, [], new Set())!.nodes;
}

/** Links and code hold only text in TiddlyWiki, so every other mark goes around them. */
function leafText(node: WikiNodeJSON): string {
  if (node.type === "image") {
    const attrs = node.attrs ?? {};
    const alt = String(attrs.alt ?? "");
    const src = String(attrs.src ?? "");
    return `[img[${alt ? `${alt}|${src}` : src}]]`;
  }
  if (node.type === "hardBreak") return "<br>";
  const text = node.text ?? "";
  const link = node.marks?.find((mark) => mark.type === "link");
  if (link) {
    const href = String(link.attrs?.href ?? "");
    return href && href !== text ? `[[${text}|${href}]]` : `[[${text}]]`;
  }
  if (!node.marks?.some((mark) => mark.type === "code")) return text;
  return text.includes("`") ? `\`\`${text}\`\`` : `\`${text}\``;
}

/** True for text that TiddlyWiki makes a link of without `[[ ]]`. */
export const isAddress = (text: string): boolean => ADDRESS_RE.exec(text)?.[0] === text;

/** Puts an address that would run on into the closing mark after it in `[[ ]]`: the same link, but it ends there. */
function endAddress(part: string, rest: string): string {
  const last = LAST_ADDRESS_RE.exec(part)?.[1];
  const address = last && ADDRESS_RE.exec(last)?.[0];
  if (!address || ADDRESS_RE.exec(last + rest)![0].length <= last.length) return part;
  return `${part.slice(0, -last.length)}[[${address}]]${last.slice(address.length)}`;
}

export function serializeInline(nodes: WikiNodeJSON[] = []): string {
  const marksAt = nodes.map((node) => (node.marks ?? []).map((mark) => mark.type));
  const reach = (type: string, index: number): number => {
    let end = index;
    while (marksAt[end]?.includes(type)) end++;
    return end;
  };
  const parts: string[] = [];
  const open: string[] = [];
  nodes.forEach((node, index) => {
    const ended = open.findIndex((type) => !marksAt[index].includes(type));
    const closing = ended === -1 ? [] : open.splice(ended).reverse();
    // The mark that lasts longest goes outside. Bold goes inside the others that end with it.
    const opening = Object.keys(DELIMITERS)
      .filter((type) => marksAt[index].includes(type) && !open.includes(type))
      .reverse()
      .sort((a, b) => reach(b, index) - reach(a, index));
    open.push(...opening);
    parts.push(...[...closing, ...opening].map((type) => DELIMITERS[type]), leafText(node));
  });
  parts.push(...open.reverse().map((type) => DELIMITERS[type]));
  return parts.reduceRight((rest, part) => endAddress(part, rest) + rest, "");
}
