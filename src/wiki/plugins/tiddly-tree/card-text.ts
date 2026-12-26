import { BOARD_LINES, TRANSCLUSION_LINE } from "../tiddly-docs/assemble";

// The board shows a card's lines as typed, but Markdown joins plain lines. So each line break that the Markdown
// parser reads as soft is saved as a hard break (`\` before the newline, or two spaces), where that changes nothing
// else in the note. Wikitext cards stay as they are.

type Break = "softbreak" | "hardbreak";
type Token = {
  type: string;
  tag: string;
  attrs: unknown;
  map: number[] | null;
  markup: string;
  info: string;
  content: string;
  hidden: boolean;
  meta: unknown;
  children: Token[] | null;
};
type Rule = (state: { src: string; pos: number; tokens: Token[] }, silent: boolean) => boolean;
type MarkdownIt = {
  parse(text: string, env: object): Token[];
  inline: { ruler: { __rules__: { name: string; fn: Rule }[]; at(name: string, rule: Rule): void } };
};

/** The parser that the note view uses: TiddlyWiki's Markdown plugin. None for a card of another type. */
function parserFor(type: unknown): MarkdownIt | undefined {
  if (type !== "text/x-markdown" && type !== "text/markdown") return undefined;
  type Parsers = Record<string, { prototype: { md: MarkdownIt } }>;
  return ($tw as unknown as { Wiki: { parsers: Parsers } }).Wiki.parsers[type]?.prototype.md;
}

const NEWLINE = /\r\n|\r|\n/;
// Keeps the newlines: lines and newlines in turn.
const PARTS = /(\r\n|\r|\n)/;

/** The parse, where each break of a block has its line, counted from 0, as `meta`. None when the parser fails. */
function parse(md: MarkdownIt, text: string): Token[] | undefined {
  const { ruler } = md.inline;
  // The parser does not say where a break is, so the two rules that make one note its line while this parse runs.
  const rules = ruler.__rules__.filter(({ name }) => name === "newline" || name === "escape");
  const originals = rules.map(({ name, fn }) => ({ name, fn }));
  for (const { name, fn } of originals) {
    ruler.at(name, (state, silent) => {
      const count = state.tokens.length;
      const found = fn(state, silent);
      const token = state.tokens[state.tokens.length - 1];
      // The position is now on the line after the break.
      if (state.tokens.length > count) token.meta = state.src.slice(0, state.pos).split("\n").length - 2;
      return found;
    });
  }
  try {
    const tokens = md.parse(text, {});
    for (const { map, children } of tokens) {
      for (const child of children ?? []) {
        if (child.type.endsWith("break")) child.meta = map ? map[0] + Number(child.meta) : -1;
      }
    }
    return tokens;
  } catch {
    // TiddlyWiki's Markdown plugin throws on some texts.
    return undefined;
  } finally {
    for (const { name, fn } of originals) ruler.at(name, fn);
  }
}

/** The lines that have a break of this kind. */
const breakLines = (tokens: Token[], kind: Break): number[] =>
  tokens
    .flatMap(({ children }) => children ?? [])
    .filter((token) => token.type === kind && Number(token.meta) >= 0)
    .map((token) => Number(token.meta));

/** All that a parse shows, with the soft breaks of the `hard` lines read as hard ones. */
function view(tokens: Token[], hard: ReadonlySet<number>): unknown[] {
  return tokens.flatMap<unknown>((token, index) => {
    const { type, tag, attrs, map, markup, info, hidden, meta, children } = token;
    if (type === "softbreak" || type === "hardbreak") return [hard.has(Number(meta)) ? "hardbreak" : type];
    let { content } = token;
    // Spaces before a break cannot be seen.
    if (type === "text" && tokens[index + 1]?.type.endsWith("break")) content = content.replace(/ +$/, "");
    if (type === "text" && !content) return [];
    // A block's own text has the added characters; its children show what they changed.
    const inside = children ? view(children, type === "inline" ? hard : new Set()) : content;
    return [[type, tag, attrs, map, markup, info, hidden, inside]];
  });
}

/** Adds to the end of these lines. */
function append(text: string, lines: number[], end: string): string {
  const parts = text.split(PARTS);
  for (const line of lines) parts[line * 2] += end;
  return parts.join("");
}

// Math and TeX environments that export reads and the board's parser does not. A `$$` pair has no blank line.
const TEX_BLOCK = /\$\$(?:(?!\n\s*\n)[\s\S])+?\$\$|\\begin\{([^{}]*)\}[\s\S]*?\\end\{\1\}/g;
// The same inside a line of text: `$x$` as Pandoc reads it, and a TeX command such as `\textbf{..}`.
const TEX_INLINE =
  /(?<![\\$])\$(?![\s$])(?:\\[\s\S]|(?!\n[ \t\r]*\n)[^$\\])*?(?<=\S|\\\\\r?\n)\$(?!\d)|\\[a-zA-Z]+(?:\[[^\]]*\])?\{[^{}]*\}/g;

/** The lines that must get no break, for export. */
function exportLines(text: string): Set<number> {
  const kept = new Set<number>();
  const keep = (first: number, last: number): void => {
    for (let line = first; line <= last; line++) kept.add(line);
  };
  const span = (match: RegExpMatchArray): [first: number, last: number] => {
    const first = text.slice(0, match.index).split(NEWLINE).length - 1;
    return [first, first + match[0].split(NEWLINE).length - 1];
  };
  // A line that export reads by itself gets no break, and nor does the line before it.
  const keepBlock = (first: number, last: number): void => keep(first - 1, last);
  text.split(NEWLINE).forEach((line, index) => {
    if (TRANSCLUSION_LINE.test(line.trim())) keepBlock(index, index);
  });
  for (const match of text.matchAll(BOARD_LINES)) keepBlock(...span(match));
  for (const match of text.matchAll(TEX_BLOCK)) keepBlock(...span(match));
  for (const match of text.matchAll(TEX_INLINE)) {
    const [first, last] = span(match);
    keep(first, last - 1);
  }
  return kept;
}

const RAW = new Set(["tw_expr", "html_inline"]);

/**
 * The lines that TiddlyWiki reads as a block: a macro, transclusion or tag that starts a paragraph and ends its
 * line. With a break after it, it would show inline.
 */
function blockLines(tokens: Token[]): number[] {
  return tokens.flatMap(({ children }, index) => {
    const opening = tokens[index - 1];
    if (opening?.type !== "paragraph_open" || opening.hidden) return [];
    const shown = (children ?? []).filter((child) => child.type !== "text" || child.content.trim());
    const end = shown.findIndex((child) => child.type.endsWith("break"));
    return end > 0 && RAW.has(shown[0].type) && RAW.has(shown[end - 1].type) ? [Number(shown[end].meta)] : [];
  });
}

/** Makes soft breaks hard, where that changes nothing else in the parse. */
function harden(md: MarkdownIt, text: string): string {
  const tokens = parse(md, text);
  if (!tokens) return text;
  const kept = exportLines(text);
  for (const line of blockLines(tokens)) kept.add(line);
  const soft = breakLines(tokens, "softbreak").filter((line) => !kept.has(line));
  if (!soft.length) return text;
  const same = (changed: string, lines: number[]): boolean => {
    const after = parse(md, changed);
    return !!after && JSON.stringify(view(after, new Set())) === JSON.stringify(view(tokens, new Set(lines)));
  };
  // For export, a backslash next to a `$` at the end or start of a line can open or close math.
  const rows = text.split(NEWLINE);
  const byDollar = (line: number): boolean => rows[line].endsWith("$") || /^[\s>]*\$/.test(rows[line + 1]);
  let result = text;
  const done: number[] = [];
  const add = (lines: number[], end: string): boolean => {
    if (end === "\\" && lines.some(byDollar)) return false;
    const changed = append(result, lines, end);
    if (!same(changed, [...done, ...lines])) return false;
    result = changed;
    done.push(...lines);
    return true;
  };
  // All at once, then in halves, so that one bad line in a long card does not cost a parse for every line.
  // A single line takes two spaces where a backslash would change more, such as `x^2` to a superscript.
  const split = (lines: number[]): void => {
    if (add(lines, "\\")) return;
    if (lines.length === 1) {
      add(lines, "  ");
      return;
    }
    const half = Math.ceil(lines.length / 2);
    split(lines.slice(0, half));
    split(lines.slice(half));
  };
  split(soft);
  return result;
}

/** What is typed on the board, as it is stored. */
export function fromBoard(text: string, type: unknown): string {
  const md = parserFor(type);
  if (!md) return text;
  // A line can take its break only after a later line has one. Go on until saving again changes nothing.
  const next = harden(md, text);
  return next === text ? text : fromBoard(next, type);
}

/** The stored text as the board shows it. */
export function toBoard(text: string, type: unknown): string {
  const md = parserFor(type);
  if (!md || !text.includes("\\")) return text;
  const tokens = parse(md, text);
  if (!tokens) return text;
  const parts = text.split(PARTS);
  for (const line of breakLines(tokens, "hardbreak")) parts[line * 2] = parts[line * 2].replace(/\\$/, "");
  const shown = parts.join("");
  // Without its backslash a line can become markup, such as a heading underline. Then show the text as stored.
  return fromBoard(shown, type) === fromBoard(text, type) ? shown : text;
}
