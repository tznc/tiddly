/**
 * A board is a tiddler tagged BOARD_TAG whose text is an ordinary note: one heading per column,
 * and one list line with a link per card. Everything else in the text is left as it is. Edits
 * move or replace whole lines, so two people's edits to a board merge line by line.
 */

export const BOARD_TAG = "$:/tags/Board";
/** Markdown storage turns a board's wikitext into this type. */
export const MARKDOWN = "text/x-markdown";

export interface BoardSource {
  text: string;
  type: string;
}

/** Lines `start` to `end`, without `end`. */
interface Lines {
  start: number;
  end: number;
}

export interface BoardCard extends Lines {
  /** Names this card in later edits, also when the text around it has changed. */
  key: string;
  title: string;
  /** Text after the link, and the lines nested under it. */
  note: string;
}

export interface BoardColumn extends Lines {
  key: string;
  name: string;
  cards: BoardCard[];
  /** The column's lines that are not cards. */
  text: string;
}

export interface Board {
  /** Text above the first column. */
  intro: string;
  columns: BoardColumn[];
}

interface Syntax {
  /** Groups: marker with any classes, name. */
  heading: RegExp;
  /** Groups: list marker, the rest of the line. */
  item: RegExp;
  nested: RegExp;
  marker: string;
  bullet: string;
  readLink(text: string): CardLink | null;
  writeLink(title: string, label?: string): string;
}

interface CardLink {
  title: string;
  /** Link text that differs from the title. */
  label?: string;
  rest: string;
}

/** What TiddlyWiki treats as a web link instead of a tiddler title. */
const EXTERNAL = /^(?:file|http|https|mailto|ftp|irc|news|obsidian|data|skype):[^\s<>{}[\]`|"\\^]+/i;

const readBrackets = (text: string): CardLink | null => {
  const match = /^\[\[(.*?)(?:\|(.*?))?\]\](.*)$/.exec(text);
  const title = match?.[2] || match?.[1];
  if (!match || !title || EXTERNAL.test(title)) return null;
  return { title, label: match[2] ? match[1] : undefined, rest: match[3] };
};

export const WIKITEXT_SYNTAX: Syntax = {
  heading: /^(!{1,6}(?:\.[^\s.]+)*)\s*(.*)$/,
  item: /^(\*)(?![*#;:>])\s*(.*)$/,
  nested: /^\*[*#;:>]/,
  marker: "!",
  bullet: "*",
  readLink: (text) => {
    const widget = /^<\$link to=("""|")(.*?)\1\s*\/>(.*)$/.exec(text);
    return widget ? { title: widget[2], rest: widget[3] } : readBrackets(text);
  },
  writeLink: (title, label) => {
    if (/\]\]|\]$/.test(title) || EXTERNAL.test(title) || (title.includes("|") && !label)) {
      const quote = title.includes('"') ? '"""' : '"';
      return `<$link to=${quote}${title}${quote}/>`;
    }
    return label ? `[[${label}|${title}]]` : `[[${title}]]`;
  },
};

const escapeMarkdown = (text: string) => text.replace(/[\\`*_[\]<>~|]/g, "\\$&");
const unescapeMarkdown = (text: string) => text.replace(/\\([!-/:-@[-`{-~])/g, "$1");
const decodeTitle = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

export const MARKDOWN_SYNTAX: Syntax = {
  heading: /^(#{1,6})\s+(.*)$/,
  item: /^([-*+])\s+(.*)$/,
  nested: /^\s+\S/,
  marker: "#",
  bullet: "-",
  readLink: (text) => {
    const match = /^\[((?:\\.|[^\]\\])*)\]\((?:<#((?:\\.|[^>\\])*)>|#([^)\s]*))\)(.*)$/.exec(text);
    if (!match) return readBrackets(text);
    const title = match[2] === undefined ? decodeTitle(match[3]) : unescapeMarkdown(match[2]);
    const label = unescapeMarkdown(match[1]);
    return title ? { title, label: label === title ? undefined : label, rest: match[4] } : null;
  },
  writeLink: (title, label = title) => `[${escapeMarkdown(label)}](<#${title.replace(/[\\<>]/g, "\\$&")}>)`,
};

const syntaxOf = (source: BoardSource) => (source.type === MARKDOWN ? MARKDOWN_SYNTAX : WIKITEXT_SYNTAX);
const levelOf = (marker: string) => /^[!#]+/.exec(marker)?.[0].length ?? 0;
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const isBlank = (line: string | undefined) => !line?.trim();

const linesOf = (source: BoardSource) => source.text.split("\n");
const withoutCR = (line: string) => line.replace(/\r$/, "");
/** Rewrites a line and keeps its CRLF ending, if it has one. */
const rewrite = (line: string, change: (line: string) => string) =>
  change(withoutCR(line)) + (line.endsWith("\r") ? "\r" : "");

/** Numbers repeated names, so each one gets its own key. */
const keyMaker = () => {
  const seen = new Map<string, number>();
  return (name: string) => {
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    return `${count}:${name}`;
  };
};

export const parseBoard = (source: BoardSource): Board => {
  const syntax = syntaxOf(source);
  const lines = linesOf(source).map(withoutCR);
  const columns: BoardColumn[] = [];
  const intro: string[] = [];
  const text = new Map<BoardColumn, string[]>();
  const columnKey = keyMaker();
  const cardKey = keyMaker();
  let level = 0;
  let inCode = false;

  lines.forEach((line, index) => {
    const column = columns[columns.length - 1];
    const fence = line.startsWith("```");
    const heading = !inCode && !fence ? syntax.heading.exec(line) : null;
    if (heading && (!level || levelOf(heading[1]) <= level)) {
      level ||= levelOf(heading[1]);
      if (column) column.end = index;
      const name = oneLine(heading[2]);
      const next = { key: columnKey(name), name, cards: [], text: "", start: index, end: lines.length };
      columns.push(next);
      text.set(next, []);
      return;
    }
    const link = inCode || !column ? null : syntax.readLink(syntax.item.exec(line)?.[2] ?? "");
    if (fence) inCode = !inCode;
    if (link) {
      const { title, rest } = link;
      column.cards.push({ key: cardKey(title), title, note: rest.trim(), start: index, end: index + 1 });
      return;
    }
    const card = column?.cards[column.cards.length - 1];
    if (card?.end === index && !inCode && syntax.nested.test(line)) {
      card.end = index + 1;
      card.note = [card.note, line.replace(/^[\s*#;:>+-]+/, "")].filter(Boolean).join("\n");
      return;
    }
    (column ? text.get(column)! : intro).push(line);
  });

  for (const column of columns) column.text = text.get(column)!.join("\n").trim();
  return { intro: intro.join("\n").trim(), columns };
};

const findCard = (board: Board, key: string) =>
  board.columns.flatMap((column) => column.cards).find((card) => card.key === key);
const findColumn = (board: Board, key: string) => board.columns.find((column) => column.key === key);

/** Puts `block` in `column` before its card `index`, or after its last card. Skips the lines of `moved`. */
const insertCard = (
  source: BoardSource,
  column: BoardColumn,
  index: number,
  block: string[],
  moved?: BoardCard,
): string => {
  const lines = linesOf(source);
  const others = column.cards.filter((card) => card !== moved);
  let at = others[index]?.start ?? others[others.length - 1]?.end;
  let lead: string[] = [];
  if (at === undefined) {
    const isMoved = (line: number) => moved !== undefined && line >= moved.start && line < moved.end;
    at = column.end;
    while (at > column.start + 1 && (isBlank(lines[at - 1]) || isMoved(at - 1))) at--;
    // A list line straight after a paragraph would be read as part of that paragraph.
    if (at > column.start + 1) lead = [""];
  }
  if (moved && at >= moved.start && at <= moved.end) return source.text;
  const keep = (from: number) => !moved || from < moved.start || from >= moved.end;
  return [
    ...lines.slice(0, at).filter((_line, i) => keep(i)),
    ...lead,
    ...block,
    ...lines.slice(at).filter((_line, i) => keep(i + at)),
  ].join("\n");
};

/** Moves a card. `index` is its place among the column's other cards. */
export const moveCard = (source: BoardSource, cardKey: string, columnKey: string, index: number): string => {
  const board = parseBoard(source);
  const card = findCard(board, cardKey);
  const column = findColumn(board, columnKey);
  if (!card || !column) return source.text;
  return insertCard(source, column, index, linesOf(source).slice(card.start, card.end), card);
};

export const addCard = (source: BoardSource, columnKey: string, title: string): string => {
  const column = findColumn(parseBoard(source), columnKey);
  const syntax = syntaxOf(source);
  if (!column) return source.text;
  return insertCard(source, column, column.cards.length, [`${syntax.bullet} ${syntax.writeLink(title)}`]);
};

const withoutLines = (source: BoardSource, range: Lines | undefined): string =>
  range
    ? linesOf(source)
        .filter((_line, index) => index < range.start || index >= range.end)
        .join("\n")
    : source.text;

export const removeCard = (source: BoardSource, key: string): string =>
  withoutLines(source, findCard(parseBoard(source), key));

export const deleteColumn = (source: BoardSource, key: string): string =>
  withoutLines(source, findColumn(parseBoard(source), key));

export const addColumn = (source: BoardSource, name: string): string => {
  const title = oneLine(name);
  if (!title) return source.text;
  const syntax = syntaxOf(source);
  const first = parseBoard(source).columns[0];
  const level = first ? levelOf(linesOf(source)[first.start]) : 1;
  const above = source.text.trimEnd();
  return `${above ? `${above}\n\n` : ""}${syntax.marker.repeat(level)} ${title}\n`;
};

export const renameColumn = (source: BoardSource, key: string, name: string): string => {
  const title = oneLine(name);
  const column = findColumn(parseBoard(source), key);
  if (!title || !column) return source.text;
  const lines = linesOf(source);
  lines[column.start] = rewrite(lines[column.start], (line) => `${syntaxOf(source).heading.exec(line)![1]} ${title}`);
  return lines.join("\n");
};

/** Moves a column. `index` is its place among the other columns. */
export const moveColumn = (source: BoardSource, key: string, index: number): string => {
  const { columns } = parseBoard(source);
  const column = columns.find((entry) => entry.key === key);
  if (!column || columns.indexOf(column) === index) return source.text;
  const lines = linesOf(source);
  const sections = columns
    .filter((entry) => entry !== column)
    .map((entry) => lines.slice(entry.start, entry.end).join("\n"));
  sections.splice(index, 0, lines.slice(column.start, column.end).join("\n"));
  const intro = columns[0].start ? `${lines.slice(0, columns[0].start).join("\n")}\n` : "";
  return `${intro}${sections.map((section) => section.trimEnd()).join("\n\n")}\n`;
};

/** Points the cards of a renamed note at its new title. */
export const relinkCards = (source: BoardSource, from: string, to: string): string => {
  const syntax = syntaxOf(source);
  const lines = linesOf(source);
  const cards = parseBoard(source).columns.flatMap((column) => column.cards);
  for (const card of cards.filter((entry) => entry.title === from)) {
    lines[card.start] = rewrite(lines[card.start], (line) => {
      const [, bullet, rest] = syntax.item.exec(line)!;
      const link = syntax.readLink(rest)!;
      return `${bullet} ${syntax.writeLink(to, link.label)}${link.rest}`;
    });
  }
  return lines.join("\n");
};
