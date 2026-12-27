// The board shows a card's lines as typed, but Markdown joins plain lines. So each line break that the Markdown
// parser reads as soft is saved as a hard break: two spaces before the newline. Not a `\`, which export and some
// Markdown rules (`x^2`, `$$`, a line that is only `{{Note}}`) would read as text. Wikitext cards stay as they are.

type Break = "softbreak" | "hardbreak";
type Token = {
  type: string;
  map: number[] | null;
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

const RAW = new Set(["tw_expr", "html_inline"]);

/**
 * The lines that TiddlyWiki reads as a block: a macro, transclusion or tag that starts a paragraph and ends its
 * line, and more of them right below. With a break after it, it would show inline.
 */
function blockLines(tokens: Token[]): number[] {
  return tokens.flatMap(({ children }, index) => {
    const opening = tokens[index - 1];
    if (opening?.type !== "paragraph_open" || opening.hidden) return [];
    const lines: number[] = [];
    let row: Token[] = [];
    for (const child of children ?? []) {
      if (!child.type.endsWith("break")) {
        if (child.type !== "text" || child.content.trim()) row.push(child);
        continue;
      }
      if (!RAW.has(row[0]?.type) || !RAW.has(row[row.length - 1].type)) break;
      lines.push(Number(child.meta));
      row = [];
    }
    return lines;
  });
}

/** What is typed on the board, as it is stored. */
export function fromBoard(text: string, type: unknown): string {
  const md = parserFor(type);
  const tokens = md && parse(md, text);
  if (!tokens) return text;
  const kept = blockLines(tokens);
  const parts = text.split(PARTS);
  for (const line of breakLines(tokens, "softbreak")) {
    if (!kept.includes(line)) parts[line * 2] = `${parts[line * 2].trimEnd()}  `;
  }
  return parts.join("");
}

/** The stored text as the board shows it. The note editor writes a hard break as a `\\`. */
export function toBoard(text: string, type: unknown): string {
  const md = parserFor(type);
  const tokens = md && parse(md, text);
  if (!tokens) return text;
  const parts = text.split(PARTS);
  for (const line of breakLines(tokens, "hardbreak")) parts[line * 2] = parts[line * 2].replace(/\\$| +$/, "");
  return parts.join("");
}
