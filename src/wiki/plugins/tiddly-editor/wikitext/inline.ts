import {
  CODES_RE,
  readCode,
  srsMarkerSource,
  textNode,
  writeCodes,
  type WikiMarkJSON,
  type WikiNodeJSON,
} from "./types";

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
const LAST_ADDRESS_RE = new RegExp(`(?:^|[^~])(${WEB}|${SYSTEM})$`);

// Everything TiddlyWiki reads whole, so that marks are never looked for inside. What has no group stays text.
const TOKEN_RE = new RegExp(
  [
    String.raw`\[img\[(?<image>[^\]]+)\]\]`,
    String.raw`\[\[(?!\]\])(?<label>[^|\n]+?)(?:\|(?<target>.*?))?\]\]`,
    "``(?!``)(?<wideCode>[^]+?)``",
    "`(?!`)(?<code>[^`]+)`",
    String.raw`(?<lineBreak><br\s*\/?>)`,
    CODES_RE,
    `~?${ADDRESS}`,
    String.raw`\[ext\[[^]*?\]\]`,
    String.raw`\[img[^\[\]]*\[[^\]]+\]\]`,
    String.raw`(?<srsSpace>[ \t]*)<!--srs:(?<srs>[0-9a-z]+)-->`,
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
// Each run of the characters a web address can hold, once, with the `|` that ends it.
const ADDRESS_RUN_RE = /([^\s<>{}[\]\x60|"\\^]+)(\|?)/g;
const WEB_START_RE = /(?:file|https?|mailto|ftp|irc|news|data|skype):./;

/** An empty comment after each web address before a `|`, so that the address does not run on into its entity. */
export const stopAddresses = (text: string): string =>
  text.replace(ADDRESS_RUN_RE, (all, run: string, bar: string) =>
    bar && WEB_START_RE.test(run) ? `${run}<!---->${bar}` : all,
  );

/**
 * Finds where what TiddlyWiki reads whole in a table cell ends, a `|` included. TOKEN_RE is looser: with it,
 * `x<y|z>w` would be a tag that keeps the row from splitting. No step goes back to an earlier choice, and each search
 * is remembered, so that the time grows with the length of the text and not faster.
 */
function cellTokens(text: string): (at: number) => number {
  const places = new Map<string, number[]>();
  const stops = new Map<number, number>();
  const suffixes = new Map<number, number>();
  /** The first `closer` at or after `from`, or -1. */
  const find = (closer: string, from: number): number => {
    let all = places.get(closer);
    if (!all) {
      places.set(closer, (all = []));
      for (let at = text.indexOf(closer); at !== -1; at = text.indexOf(closer, at + 1)) all.push(at);
    }
    let low = 0;
    let high = all.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (all[middle] < from) low = middle + 1;
      else high = middle;
    }
    return all[low] ?? -1;
  };
  /** The end of `closer`, or 0. */
  const end = (closer: string, from: number): number => {
    const at = find(closer, from);
    return at === -1 ? 0 : at + closer.length;
  };
  /** The end of what the sticky `re` reads at `at`, or 0. */
  const read = (re: RegExp, at: number): number => {
    re.lastIndex = at;
    return re.test(text) ? re.lastIndex : 0;
  };
  /** The end of an attribute value, in the order TiddlyWiki tries the forms. */
  const value = (at: number): number => {
    const starts = (opener: string) => text.startsWith(opener, at);
    const whole = (opener: string, closer: string, least = 0) =>
      starts(opener) ? end(closer, at + opener.length + least) : 0;
    const transcluded = () => {
      const close = starts("{{") ? find("}", at + 2) : -1;
      return close > at + 2 && text[close + 1] === "}" ? close + 2 : 0;
    };
    return (
      whole('"""', '"""') ||
      whole('"', '"') ||
      whole("'", "'") ||
      whole("[[", "]]") ||
      whole("{{{", "}}}", 1) ||
      transcluded() ||
      whole("<<", ">>") ||
      whole("`", "`") ||
      read(/[^/\s<>"'\x60=]+/y, at)
    );
  };
  /** Where the attributes of a tag or image stop. What an earlier one passed is not read again. */
  const attributes = (from: number, inImage = false): number => {
    const passed: number[] = [];
    let at = read(/\s*/y, from);
    const key = () => at * 2 + Number(inImage);
    let stop = stops.get(key());
    while (stop === undefined) {
      passed.push(key());
      // In an image, `[` starts the source.
      const name = inImage && text[at] === "[" ? 0 : read(/[^/\s>"'\x60=]+/y, at);
      const equals = name ? read(/\s*=\s*/y, name) : 0;
      const after = equals ? value(equals) : name;
      if (!after) stop = name || at;
      else {
        at = read(/\s*/y, after);
        stop = stops.get(key());
      }
    }
    for (const each of passed) stops.set(each, stop);
    return stop;
  };
  const tag = (at: number): number => {
    const named = read(/<\/?[A-Za-z0-9$.][\w$.-]*(?=[\s/>])/y, at);
    return named ? read(/\/?>/y, attributes(named)) : 0;
  };
  const image = (at: number): number => {
    const open = attributes(at + 4, true);
    if (text[open] !== "[") return 0;
    const close = find("]", open + 1);
    return close > open + 1 && text[close + 1] === "]" ? close + 2 : 0;
  };
  /** `{{{ filter |tooltip||template}}style}` */
  const filtered = (at: number): number => {
    const bar = find("|", at + 3);
    let close = find("}}", at + 4);
    if (bar !== -1 && (close === -1 || bar < close)) {
      let suffix = suffixes.get(bar);
      if (suffix === undefined) suffixes.set(bar, (suffix = read(/(?:\|[^|{}]+)?(?:\|\|[^|{}]+)?\}\}/y, bar)));
      close = bar > at + 3 && suffix ? suffix - 2 : -1;
    }
    return close === -1 ? 0 : end("}", close + 2);
  };
  /** `((filter))` or `((filter||template))` */
  const listed = (at: number): number => {
    const body = read(/\(\([^()|]+/y, at);
    if (!body) return 0;
    const close = text.startsWith("||", body) ? find(")", body + 2) : body;
    return close !== -1 && text.startsWith("))", close) ? close + 2 : 0;
  };
  const code = (at: number): number => {
    const wide = text[at + 1] === "`" && end("``", at + 2);
    return wide || end("`", at + 1);
  };
  return (at) => {
    const starts = (opener: string) => text.startsWith(opener, at);
    switch (text[at]) {
      case "`":
        return code(at);
      case "[":
        if (starts("[[")) return end("]]", at + 2);
        if (starts("[ext[")) return end("]]", at + 5);
        return starts("[img") ? image(at) : 0;
      case "<":
        if (starts("<!--")) return end("-->", at + 4);
        if (read(/<<[^\s>"'=:]/y, at)) return end(">>", at + 3) || tag(at);
        if (read(/<%\s*if\s/y, at)) return end("%>", at + 4);
        return tag(at);
      case "{":
        if (starts("{{{")) {
          const whole = filtered(at);
          if (whole) return whole;
        }
        return read(/\{\{[^{}|]*(?:\|\|[^|{}]+)?(?:\|[^{}]+)?\}\}/y, at);
      case "(":
        if (starts("(((") && find(")))", at + 4) !== -1) return end(")))", at + 4);
        return listed(at);
      default:
        return 0;
    }
  };
}

/** `change` applied to the text between the links, code, macros and the like that TiddlyWiki reads whole in a cell. */
export function outsideTokens(text: string, change: (part: string) => string): string {
  const tokenEnd = cellTokens(text);
  let result = "";
  let last = 0;
  for (let at = 0; at < text.length; ) {
    const end = tokenEnd(at);
    if (!end) {
      at++;
      continue;
    }
    result += change(text.slice(last, at)) + text.slice(at, end);
    last = at = end;
  }
  return result + change(text.slice(last));
}

/** `text` in pieces: each token that `wanted` takes is a piece of its own, and no other token is looked into. */
export function splitAtTokens(text: string, wanted: (token: string) => boolean): string[] {
  const tokenEnd = cellTokens(text);
  const pieces: string[] = [];
  let last = 0;
  for (let at = 0; at < text.length; ) {
    const end = tokenEnd(at);
    if (end && wanted(text.slice(at, end))) {
      pieces.push(text.slice(last, at), text.slice(at, end));
      last = end;
    }
    at = end || at + 1;
  }
  pieces.push(text.slice(last));
  return pieces.filter((piece) => piece !== "");
}

/** `{{Title}}`: not a filter, a template, a field, an index or a `{{c1::cloze}}`. */
export const EMBED_RE = /(?<!\{)\{\{(?!\{)((?:(?!!!|##|::)[^{}|])+)\}\}(?!\})/g;

// `@@color:red; text@@` and `@@.class text@@`: the style is not text to look for marks in.
const HIGHLIGHT_STYLE_RE = /(?:[^.\s:]+:[^\r\n;]+;)*(?:\.\S+\s+)?/y;

const withMarks = (node: WikiNodeJSON, marks: WikiMarkJSON[]): WikiNodeJSON =>
  marks.length > 0 ? { ...node, marks } : node;

/** The node that a token stands for, or null when its source stays text. */
function tokenNode(token: RegExpExecArray, marks: WikiMarkJSON[]): WikiNodeJSON | null {
  const groups: Record<string, string | undefined> = token.groups!;
  const { image, label, target, code = groups.wideCode, lineBreak } = groups;
  if (groups.srs) return withMarks({ type: "srsMarker", attrs: { id: groups.srs, space: groups.srsSpace } }, marks);
  if (image !== undefined) {
    const sepIndex = image.indexOf("|");
    const alt = sepIndex === -1 ? "" : image.slice(0, sepIndex);
    return withMarks({ type: "image", attrs: { src: image.slice(sepIndex + 1), alt } }, marks);
  }
  if (label !== undefined) return textNode(label, [...marks, { type: "link", attrs: { href: target || label } }]);
  if (code !== undefined) return textNode(code, [...marks, { type: "code" }]);
  const character = groups.entity && readCode(groups.entity);
  if (character) {
    const text = token[0].replaceAll(groups.entity!, character);
    return textNode(text, [...marks, { type: "entity", attrs: { code: groups.entity } }]);
  }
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
      const node = tokenNode(match, marks);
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
  if (node.type === "srsMarker") return srsMarkerSource(node.attrs);
  const text = node.text ?? "";
  const link = node.marks?.find((mark) => mark.type === "link");
  if (link) {
    const href = String(link.attrs?.href ?? "");
    return href && href !== text ? `[[${text}|${href}]]` : `[[${text}]]`;
  }
  const has = (type: string) => node.marks?.some((mark) => mark.type === type);
  const entity = node.marks?.find((mark) => mark.type === "entity");
  if (!has("code")) return entity ? writeCodes(text, entity) : text;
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

/** `softBreak` is written for a line break inside a paragraph. Elsewhere the text has one line, so it is a space. */
export function serializeInline(nodes: WikiNodeJSON[] = [], softBreak = " "): string {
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
    parts.push(
      ...[...closing, ...opening].map((type) => DELIMITERS[type]),
      node.type === "softBreak" ? softBreak : leafText(node),
    );
  });
  parts.push(...open.reverse().map((type) => DELIMITERS[type]));
  return parts.reduceRight((rest, part) => endAddress(part, rest) + rest, "");
}
