// The board shows a card's lines as typed, but Markdown joins plain lines. So each line break that the Markdown
// parser reads as soft is saved as a hard break (`\` before the newline). Wikitext cards stay as they are.

type Break = "softbreak" | "hardbreak";
type Token = { type: string; map: number[] | null; meta: unknown; children: Token[] | null };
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

/** The lines, counted from 0, that end in a break of this kind. */
function breakLines(md: MarkdownIt, text: string, kind: Break): number[] {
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
    return md.parse(text, {}).flatMap(({ map, children }) => {
      const breaks = (children ?? []).filter((token) => token.type === kind);
      return map ? breaks.map((token) => map[0] + Number(token.meta)) : [];
    });
  } finally {
    for (const { name, fn } of originals) ruler.at(name, fn);
  }
}

/** Changes the ends of the lines that have a break of this kind, and nothing else. */
function atBreaks(md: MarkdownIt, text: string, kind: Break, change: (line: string) => string): string {
  // Lines and newlines in turn.
  const parts = text.split(/(\r\n|\r|\n)/);
  for (const line of breakLines(md, text, kind)) parts[line * 2] = change(parts[line * 2]);
  return parts.join("");
}

/** What is typed on the board, as it is stored. */
export function fromBoard(text: string, type: unknown): string {
  const md = parserFor(type);
  return md ? atBreaks(md, text, "softbreak", (line) => `${line}\\`) : text;
}

/** The stored text as the board shows it. */
export function toBoard(text: string, type: unknown): string {
  const md = parserFor(type);
  if (!md || !text.includes("\\")) return text;
  const shown = atBreaks(md, text, "hardbreak", (line) => line.replace(/\\$/, ""));
  // Without its backslash a line can become markup, such as a heading underline. Then show the text as stored.
  return fromBoard(shown, type) === fromBoard(text, type) ? shown : text;
}
