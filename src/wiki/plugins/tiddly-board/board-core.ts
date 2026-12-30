/**
 * A board is a tiddler tagged BOARD_TAG whose text is an ordinary note: one heading per column,
 * and one list line with a link per card. Everything else in the text is left as it is. Edits
 * move or replace whole lines, so two people's edits to a board merge line by line.
 */

import { toPlainSnippet } from "../lib/snippet";
import { moveLines } from "./move-lines";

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
  /** The marker that closes a code block which the text leaves open. */
  openFence?: string;
}

interface Syntax {
  /** Groups: marker with any classes, name, closing marker. */
  heading: RegExp;
  /** Groups: indent with list marker, the rest of the line. */
  item: RegExp;
  /** Whether a line under a card, whose bullet is indented by `indent`, belongs to it. */
  nested(line: string, indent: number): boolean;
  /** Whether lists can be indented, and their items can hold paragraphs after a blank line. */
  indents?: boolean;
  /** The words of a card's line, without the markup. */
  plain(text: string): string;
  /** A column name as it reads in a heading, and as it is written there. */
  name(heading: string): string;
  escape(name: string): string;
  /** Groups: indent, the marker that opens a code block. */
  fence: RegExp;
  closes(line: string, marker: string): boolean;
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

/** Code spans and links show their text as it is written. */
const AS_WRITTEN = /(``?)[\s\S]*?(?:\1|$)|\[(?:ext)?\[.*?\]\]/.source;
/**
 * What TiddlyWiki would read as an element, a macro, a transclusion or an entity instead of as typed.
 * Markdown storage also refuses a `>>` or `}}`.
 */
const WIKITEXT_LIVE = new RegExp(`${AS_WRITTEN}|[<{]|&(?=#?[a-zA-Z0-9]{2,8};)|>>|\\}\\}`, "g");
const ENTITIES: Record<string, string> = {
  "<": "&lt;",
  "{": "&#123;",
  "&": "&amp;",
  ">>": "&gt;&gt;",
  "}}": "&#125;&#125;",
};
const CHARACTERS: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&#123;": "{", "&#125;": "}", "&amp;": "&" };
const ENTITY = Object.keys(CHARACTERS).join("|");
const WIKITEXT_ESCAPED = new RegExp(`${AS_WRITTEN}|${ENTITY}`, "g");
const MARKDOWN_ESCAPED = new RegExp(`\\\\([!-/:-@[-\`{-~])|(\`+)(?!\`).*?(?<!\`)\\2(?!\`)|${ENTITY}`, "g");

const escapeWikitext = (name: string) =>
  name.replace(WIKITEXT_LIVE, (match) => {
    // A lone `>>` or `}}` is no markup, and stays.
    const lone = (match === ">>" && !name.includes("<")) || (match === "}}" && !name.includes("{"));
    return lone ? match : (ENTITIES[match] ?? match);
  });

/** Private characters, one for each ASCII sign, that no rule for markup looks for. */
const HIDE = 0xe000;
const hide = (text: string) =>
  text.replace(/[!-/:-@[-`{-~]/g, (sign) => String.fromCharCode(HIDE + sign.charCodeAt(0)));
const unhide = (text: string) =>
  text.replace(/[\ue000-\ue07f]/g, (sign) => String.fromCharCode(sign.charCodeAt(0) - HIDE).replace("\0", ""));
/** The words of a line in which `hide` has been used on what is text. A line of only markup stays as it is. */
const words = (text: string) => {
  // The mark in front keeps a number such as "2." from being read as the start of a list.
  const plain = toPlainSnippet(String.fromCharCode(HIDE) + text);
  return unhide(plain).trim() || unhide(text);
};

export const WIKITEXT_SYNTAX: Syntax = {
  heading: /^(!{1,6}(?:\.[^\s.]+)*)\s*(.*)$/,
  item: /^(\*)(?![*#;:>])\s*(.*)$/,
  nested: (line) => /^\*[*#;:>]/.test(line),
  plain: (text) => words(text.replace(/(``?)(.+?)\1/g, (_match, _mark, code: string) => hide(code))),
  name: (heading) => heading.replace(WIKITEXT_ESCAPED, (match) => CHARACTERS[match] ?? match),
  escape: escapeWikitext,
  fence: /^()(```)/,
  closes: (line) => line.startsWith("```"),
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

export const escapeMarkdown = (text: string) => text.replace(/[\\`*_[\]<>~|&]/g, "\\$&");
export const unescapeMarkdown = (text: string) => text.replace(/\\([!-/:-@[-`{-~])/g, "$1");
const plainMarkdown = (text: string) =>
  words(
    text
      .replace(
        /\\([!-/:-@[-`{-~])|(`+)(?!`)(.*?)(?<!`)\2(?!`)/g,
        (_match, escaped?: string, _mark?: string, code = "") => hide(escaped ?? code),
      )
      // An address in angle brackets can hold spaces.
      .replace(/\]\(<[^<>]*>\)/g, "]()"),
  );
const indentOf = (line: string) => /^\s*/.exec(line)![0].replace(/\t/g, "    ").length;
/** `line` as it reads inside a list item whose text starts `columns` in. */
const outdent = (line: string, columns: number) =>
  columns ? " ".repeat(Math.max(0, indentOf(line) - columns)) + line.trimStart() : line;
const LIST_LINE = /^\s*(?:[-*+]|\d+[.)])\s/m;
export const decodeTitle = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

export const MARKDOWN_SYNTAX: Syntax = {
  // As in Markdown, # signs after a space at the end are no part of the name.
  heading: /^(#{1,6})\s+(.*?)(\s+#+\s*)?$/,
  item: /^( {0,3}[-*+])\s+(.*)$/,
  nested: (line, indent) => Boolean(line.trim()) && indentOf(line) > indent,
  indents: true,
  plain: plainMarkdown,
  name: (heading) =>
    heading.replace(MARKDOWN_ESCAPED, (match, escaped?: string) => escaped ?? CHARACTERS[match] ?? match),
  escape: (name) => escapeMarkdown(name).replace(/(^|\s)(#+)$/, "$1\\$2"),
  // Backticks further along the line make it inline code, not a fence.
  fence: /^( {0,3})(`{3,}(?!.*`)|~{3,})/,
  closes: (line, marker) => /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line)?.[1].startsWith(marker) ?? false,
  marker: "#",
  bullet: "-",
  readLink: (text) => {
    // A bare destination can hold escaped characters and one level of balanced parentheses.
    const match = /^\[((?:\\.|[^\]\\])*)\]\((?:<#((?:\\.|[^>\\])*)>|#((?:\\.|\([^()\s]*\)|[^()\s\\])*))\)(.*)$/.exec(
      text,
    );
    if (!match) return readBrackets(text);
    // TiddlyWiki decodes %20 and the like in both forms of the destination.
    const title = decodeTitle(unescapeMarkdown(match[2] ?? match[3]));
    const label = unescapeMarkdown(match[1]);
    return title ? { title, label: label === title ? undefined : label, rest: match[4] } : null;
  },
  writeLink: (title, label = title) => {
    // Markdown drops spaces at the end of an address.
    const address = title
      .replace(/%/g, "%25")
      .replace(/[\\<>&]/g, "\\$&")
      .replace(/\s+$/, encodeURIComponent);
    return `[${escapeMarkdown(label)}](<#${address}>)`;
  },
};

/** The label of a wikitext card for a title with `|`, which a label cannot hold. */
const pipeLabel = (title: string) => (title.includes("|") ? title.replaceAll("|", "-") : undefined);
/** The link of a card line. */
const cardLink = (syntax: Syntax, title: string, label?: string) =>
  syntax.writeLink(title, label || (syntax === WIKITEXT_SYNTAX ? pipeLabel(title) : undefined));

const syntaxOf = (source: BoardSource) => (source.type === MARKDOWN ? MARKDOWN_SYNTAX : WIKITEXT_SYNTAX);
const levelOf = (marker: string) => /^[!#]+/.exec(marker)?.[0].length ?? 0;
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const isBlank = (line: string | undefined) => !line?.trim();

const linesOf = (source: BoardSource) => source.text.split("\n");
const withoutCR = (line: string) => line.replace(/\r$/, "");
/** Rewrites a line and keeps its CRLF ending, if it has one. */
const rewrite = (line: string, change: (line: string) => string) =>
  change(withoutCR(line)) + (line.endsWith("\r") ? "\r" : "");

/** Whether an HTML comment is open after `text`. Marks in code spans or after a backslash are text. */
const commentAfter = (text: string, open: boolean) =>
  (text.match(/\\.|(`+).*?\1|<!--|-->/g) ?? []).reduce(
    (inside, mark) => (inside ? !mark.includes("-->") : mark === "<!--"),
    open,
  );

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
  // A code block in a list item starts its lines `indent` columns in, and ends with the item, closed or not.
  let code: { marker: string; indent: number } | undefined;
  // The indent of the list item that the lines are in, if they are in one.
  let itemIndent: number | undefined;
  let inComment = false;
  // A comment that nothing closes is text, so it cannot hide the rest of the board.
  const lastClose = lines.map((line) => line.includes("-->")).lastIndexOf(true);

  lines.forEach((line, index) => {
    const column = columns[columns.length - 1];
    const indent = indentOf(line);
    const deeper = itemIndent !== undefined && indent > itemIndent;
    const indented = Boolean(syntax.indents) && !isBlank(line) && indent >= (itemIndent ?? 0) + 2;
    if (code?.indent && !indented && !isBlank(line)) code = undefined;
    const wasComment = inComment;
    const literal = Boolean(code) || wasComment;
    // In a list item, a code block's marks count from the item's text, not from the margin.
    const inside = syntax.indents && itemIndent !== undefined && indent >= itemIndent + 2 ? itemIndent + 2 : 0;
    const fence = literal ? null : syntax.fence.exec(outdent(line, inside));
    const heading = literal || fence ? null : syntax.heading.exec(line);
    if (heading && (!level || levelOf(heading[1]) <= level)) {
      level ||= levelOf(heading[1]);
      if (column) column.end = index;
      const name = syntax.name(oneLine(heading[2]));
      const next = {
        key: columnKey(name),
        name,
        cards: [],
        text: "",
        start: index,
        end: lines.length,
      };
      columns.push(next);
      text.set(next, []);
      itemIndent = undefined;
      return;
    }
    // A list line under another item is part of that item, not a card of its own.
    const link = literal || !column || deeper ? null : syntax.readLink(syntax.item.exec(line)?.[2] ?? "");
    if (code) {
      if (syntax.closes(outdent(line, code.indent), code.marker)) code = undefined;
    } else if (fence) {
      code = { marker: fence[2], indent: inside };
      // A code block outside the list item also ends the list.
      if (!inside) itemIndent = undefined;
    } else {
      inComment = commentAfter(link ? link.rest : line, inComment) && lastClose > index;
    }
    // Lines in code or a comment start and end no list. A blank line ends one, unless what follows is indented.
    const ends = !indented && !isBlank(line) && (!deeper || isBlank(lines[index - 1]));
    if (!literal && /^ {0,3}(?:[-*+]|\d+[.)])\s/.test(line) && (syntax.indents || !indent)) {
      if (!deeper) itemIndent = indent;
    } else if (!literal && ends) itemIndent = undefined;
    if (link) {
      const { title, rest } = link;
      column.cards.push({
        key: cardKey(title),
        title,
        note: syntax.plain(rest.trim()),
        start: index,
        end: index + 1,
      });
      return;
    }
    const card = column?.cards[column.cards.length - 1];
    const belongs = (own: number) => {
      // A code block that is not part of the list item is not part of the card either.
      if (fence && !code?.indent) return false;
      if (wasComment || syntax.nested(line, own)) return true;
      if (!syntax.indents || !isBlank(line)) return false;
      const next = lines.slice(index + 1).find((entry) => !isBlank(entry)) ?? "";
      return indentOf(next) >= own + (LIST_LINE.test(next) ? 1 : 2);
    };
    if (card?.end === index && belongs(indentOf(lines[card.start]))) {
      card.end = index + 1;
      const more = wasComment ? "" : line.replace(/^[\s*#;:>+-]+/, "");
      card.note = [card.note, literal || fence ? more : syntax.plain(more)].filter(Boolean).join("\n");
      return;
    }
    (column ? text.get(column)! : intro).push(line);
  });

  for (const column of columns) column.text = text.get(column)!.join("\n").trim();
  const openFence = code && !code.indent ? code.marker : undefined;
  return { intro: intro.join("\n").trim(), columns, openFence };
};

const findCard = (board: Board, key: string) =>
  board.columns.flatMap((column) => column.cards).find((card) => card.key === key);
const findColumn = (board: Board, key: string) => board.columns.find((column) => column.key === key);

/** Puts `card`, a new line or a card of the board, in `column` before its card `index`, or after its last card. */
const insertCard = (
  source: BoardSource,
  board: Board,
  column: BoardColumn,
  index: number,
  card: string | BoardCard,
): string => {
  const moved = typeof card === "string" ? undefined : card;
  const lines = linesOf(source);
  const others = column.cards.filter((other) => other !== moved);
  let at = others[index]?.start ?? others[others.length - 1]?.end;
  let lead: string[] = [];
  if (at === undefined) {
    if (moved && column.cards.includes(moved)) return source.text;
    const isMoved = (line: number) => moved !== undefined && line >= moved.start && line < moved.end;
    at = column.end;
    while (at > column.start + 1 && (isBlank(lines[at - 1]) || isMoved(at - 1))) at--;
    // Only the last column can end inside a code block that nothing closes.
    if (board.openFence && column.end === lines.length) lead = [board.openFence, ""];
    else if (at > column.start + 1) {
      // A list line straight after a paragraph would be read as part of that paragraph.
      // A blank line that is already there does that: one more would stay when the card leaves.
      // The empty piece after the final newline is not a blank line: after it, the text would lose that newline.
      if (at < lines.length - 1 && isBlank(lines[at])) at++;
      else lead = [""];
    }
  }
  // The card takes the indent of the list it goes into, or one of the two would end up inside the other.
  // Without cards there, a list of other items only takes a card that is not indented.
  const beside = others[index] ?? others[others.length - 1];
  const indent = beside ? indentOf(lines[beside.start]) : LIST_LINE.test(column.text) ? 0 : undefined;
  if (typeof card === "string") {
    // In CRLF text a new line needs its CR, or the text could end in a bare LF.
    const cr = lines[column.start].endsWith("\r") ? "\r" : "";
    return [...lines.slice(0, at), ...lead, " ".repeat(indent ?? 0) + card + cr, ...lines.slice(at)].join("\n");
  }
  if (at >= card.start && at <= card.end) return source.text;
  const shift = indent === undefined ? 0 : indent - indentOf(lines[card.start]);
  for (let line = card.start; line < card.end; line++) {
    if (shift < 0) lines[line] = lines[line].replace(new RegExp(`^ {0,${-shift}}`), "");
    else if (!isBlank(lines[line])) lines[line] = " ".repeat(shift) + lines[line];
  }
  return moveLines(lines, card.start, card.end, at, lead).join("\n");
};

/** Moves a card. `index` is its place among the column's other cards. */
export const moveCard = (source: BoardSource, cardKey: string, columnKey: string, index: number): string => {
  const board = parseBoard(source);
  const card = findCard(board, cardKey);
  const column = findColumn(board, columnKey);
  if (!card || !column) return source.text;
  return insertCard(source, board, column, index, card);
};

export const addCard = (source: BoardSource, columnKey: string, title: string): string => {
  const board = parseBoard(source);
  const column = findColumn(board, columnKey);
  const syntax = syntaxOf(source);
  if (!column) return source.text;
  return insertCard(source, board, column, column.cards.length, `${syntax.bullet} ${cardLink(syntax, title)}`);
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
  const { columns, openFence } = parseBoard(source);
  const first = columns[0];
  const level = first ? levelOf(linesOf(source)[first.start]) : 1;
  const above = [source.text.trimEnd(), openFence].filter(Boolean).join("\n");
  return `${above ? `${above}\n\n` : ""}${syntax.marker.repeat(level)} ${syntax.escape(title)}\n`;
};

/** A heading that reads as `name`, with the markup of `raw` around the part of the name that changed. */
const renameHeading = (syntax: Syntax, raw: string, name: string): string => {
  const shown = syntax.name(raw);
  let head = 0;
  while (head < Math.min(shown.length, name.length) && shown[head] === name[head]) head++;
  let tail = 0;
  while (tail < Math.min(shown.length, name.length) - head && shown.at(-1 - tail) === name.at(-1 - tail)) tail++;
  // Where those parts end and start in `raw`, which also holds the escapes.
  let start = raw.length;
  while (start && syntax.name(raw.slice(0, start)) !== name.slice(0, head)) start--;
  let end = 0;
  while (end < raw.length && syntax.name(raw.slice(end)) !== name.slice(name.length - tail)) end++;
  const changed = name.slice(head, name.length - tail);
  // In a code span the new text goes in as typed. A name that would read differently is written without markup.
  const written = [syntax.escape(changed), changed].map((text) => raw.slice(0, start) + text + raw.slice(end));
  const reads = (text: string) => syntax.heading.exec(`${syntax.marker} ${text}`)?.[2] === text;
  return written.find((text) => syntax.name(text) === name && reads(text)) ?? syntax.escape(name);
};

export const renameColumn = (source: BoardSource, key: string, name: string): string => {
  const title = oneLine(name);
  const column = findColumn(parseBoard(source), key);
  // The shown name has lost the heading's markup, so writing it back unchanged would escape what was markup.
  if (!title || !column || title === column.name) return source.text;
  const lines = linesOf(source);
  const syntax = syntaxOf(source);
  lines[column.start] = rewrite(lines[column.start], (line) => {
    const [, marker, raw, close = ""] = syntax.heading.exec(line)!;
    return `${marker} ${renameHeading(syntax, oneLine(raw), title)}${close}`;
  });
  return lines.join("\n");
};

/**
 * Writes `description`, in the board's own markup, at the top of a column in place of its other text. A heading in
 * it stays below the column's. A list line that starts with a link is a card, as anywhere on a board.
 */
export const describeColumn = (source: BoardSource, key: string, description: string): string => {
  const board = parseBoard(source);
  const column = findColumn(board, key);
  const text = description.replace(/\r/g, "").trim();
  if (!column || text === column.text) return source.text;
  const lines = linesOf(source);
  const marker = syntaxOf(source).marker;
  const cr = lines[column.start].endsWith("\r") ? "\r" : "";
  const isCard = (line: number) => column.cards.some((card) => line >= card.start && line < card.end);
  const first = column.cards[0]?.start ?? column.end;
  const top = column.start + 1;
  // Markdown has a blank line under its headings.
  const lead = first > top && isBlank(lines[top]) && column.cards.length ? [lines[top]] : [];
  const cards = lines.slice(first, column.end).filter((line, index) => isBlank(line) || isCard(first + index));
  const write = (own: string[]) => {
    const body = own.length ? [...own.map((line) => line + cr), cr] : [];
    const above = [...lines.slice(0, top), ...lead, ...body];
    // The empty piece after the final newline is no line of its own.
    const rest = [...cards, ...lines.slice(column.end)];
    return (rest.length || !own.length ? [...above, ...rest] : above).join("\n");
  };
  const place = board.columns.indexOf(column);
  const fits = (own: string[]) => {
    const next = parseBoard({ ...source, text: write(own) });
    const kept = next.columns[place].cards.slice(-column.cards.length || Infinity);
    const same = kept.every((card, index) => card.title === column.cards[index].title);
    return same && kept.length === column.cards.length && (!next.openFence || Boolean(board.openFence));
  };
  const own = text ? text.split("\n") : [];
  for (let tries = own.length; tries > 0; tries--) {
    const { columns } = parseBoard({ ...source, text: write(own) });
    if (columns.length <= board.columns.length) break;
    const line = columns[place + 1].start - top - lead.length;
    if (!own[line]) return source.text;
    own[line] = marker.repeat(levelOf(lines[column.start])) + own[line];
  }
  // An open code block or comment would take the cards below it in.
  const closed = [own, [...own, "```"], [...own, "~~~"], [...own, "-->"]].find(fits);
  return closed ? write(closed) : source.text;
};

/** Moves a column. `index` is its place among the other columns. */
export const moveColumn = (source: BoardSource, key: string, index: number): string => {
  const { columns } = parseBoard(source);
  const column = columns.find((entry) => entry.key === key);
  if (!column || columns.indexOf(column) === index) return source.text;
  const lines = linesOf(source);
  // A deeper heading does not start a column behind a higher one, so all get the highest level.
  const marker = syntaxOf(source).marker.repeat(Math.min(...columns.map((entry) => levelOf(lines[entry.start]))));
  const section = (entry: BoardColumn) =>
    [
      rewrite(lines[entry.start], (line) => line.replace(/^[!#]+/, marker)),
      ...lines.slice(entry.start + 1, entry.end),
    ].join("\n");
  const sections = columns.filter((entry) => entry !== column).map(section);
  sections.splice(index, 0, section(column));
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
      // A label made from the old title is made anew; one the user typed stays.
      const label = link.label === pipeLabel(from) ? undefined : link.label;
      return `${bullet} ${cardLink(syntax, to, label)}${link.rest}`;
    });
  }
  return lines.join("\n");
};
