// The board shows a card's lines as typed. The note view, the note editor and Markdown export join plain lines,
// so a line break is stored as a hard break in the card's own format: `\` in Markdown, `<br>` in wikitext.

const isMarkdown = (type: unknown): boolean => type === "text/x-markdown" || type === "text/markdown";

// Lines that start a block of their own, and lines that end one: a break there would show as text or split markup.
const MARKDOWN_STARTS = /^\s*(?:$|[-+*](?:\s|$)|1[.)](?:\s|$)|#{1,6}(?:\s|$)|[>|]|```|~~~|(?:[-*_]\s*){3,}$|=+\s*$)/;
const MARKDOWN_ENDS = /^\s*(?:$|#{1,6}(?:\s|$)|\||```|~~~|(?:[-*_]\s*){3,}$)/;
// The start of an HTML block: a block tag, or one tag alone on its line. A line that only begins with `<b>` is text.
const HTML_LINE =
  /^\s*<(?:!|\/?(?:address|article|aside|blockquote|body|caption|center|col|colgroup|dd|details|dialog|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hr|html|iframe|legend|li|main|menu|nav|ol|optgroup|option|p|pre|script|section|style|summary|table|tbody|td|textarea|tfoot|th|thead|tr|ul)(?=[\s/>]|$)|\/?[A-Za-z][\w-]*(?:\s[^<>]*)?\/?>\s*$)/i;
// Indented code cannot follow a line of a paragraph or a list item: there an indented line goes on with it.
const INDENTED = /^(?: {4}|\t)/;
const BEFORE_CODE = /^\s*(?:$|#{1,6}\s|(?:[-*_]\s*){3,}$)/;
// What the note editor escapes: a character with `\`, and angle brackets as entities. Code spans stay as they are.
const ESCAPE = /\\([`*\\~[\]_+\->#.])|(`+)[^]*?\2|&(lt|gt|amp);/g;
const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&" };
const ORDERED = /^\s*\d+[.)]\s/;
const WIKITEXT_STARTS = /^\s*(?:$|[*#;:>!|<\\]|\{\{|\$\$|```|---|""")/;
const WIKITEXT_ENDS = /^\s*(?:$|[*#;:>!|<\\]|\{\{|\$\$|```|---)/;
// Wikitext with code, hard-line blocks, widgets or HTML keeps its lines as they are.
const WIKITEXT_RAW = /```|"""|\$\$\$|<<|`[^`\n]*<br|<(?!br\s*\/?>)[A-Za-z$!/%]/;

// So does a `$$` formula or an `@@` style block over several lines: one of its marks is alone on its line.
const isRaw = (text: string): boolean =>
  WIKITEXT_RAW.test(text) || text.split("\n").some((line) => ["$$", "@@"].some((m) => line.split(m).length % 2 === 0));

/** For each line, whether it is Markdown code. */
function codeLines(lines: string[]): boolean[] {
  const code: boolean[] = [];
  let fenced = false;
  lines.forEach((line, i) => {
    const fence = /^\s*(?:```+[^`]*|~~~.*)$/.test(line);
    if (fence) fenced = !fenced;
    const indented = INDENTED.test(line) && (i === 0 || code[i - 1] || BEFORE_CODE.test(lines[i - 1]));
    code.push(fenced || fence || indented);
  });
  return code;
}

/** For each line, whether the next one goes on the same paragraph. */
function joins(lines: string[], markdown: boolean): boolean[] {
  const code = markdown ? codeLines(lines) : [];
  let html = false;
  return lines.map((line, index) => {
    const next = lines[index + 1];
    if (markdown) {
      html = line.trim() !== "" && (html || HTML_LINE.test(line));
    }
    if (code[index] || html || next === undefined) return false;
    if (!markdown) return !WIKITEXT_ENDS.test(line) && !WIKITEXT_STARTS.test(next);
    // A quote goes on with its next quoted line.
    if (/^\s*>\s*\S/.test(line) && /^\s*>\s*[^\s>\-*+#]/.test(next)) return true;
    // Table rows, and the next number of a list.
    if ((line.includes("|") && next.includes("|")) || (ORDERED.test(line) && ORDERED.test(next))) return false;
    return !MARKDOWN_ENDS.test(line) && !MARKDOWN_STARTS.test(next) && !HTML_LINE.test(next);
  });
}

// A wikitext break shows as a new line only where `fromBoard` puts it back: not in a table, list or heading.
function showBreaks(text: string): string {
  // Text and breaks in turn. The note editor saves a break on one line: `one<br> two`.
  const parts = text.split(/(<br\s*\/?>[ \n]?)/);
  let shown = parts[0];
  for (let i = 1; i < parts.length; i += 2) {
    const pair = [shown.slice(shown.lastIndexOf("\n") + 1), parts[i + 1].split("\n")[0]];
    shown += (joins(pair, false)[0] ? "\n" : parts[i]) + parts[i + 1];
  }
  return shown;
}

// The lines of a Markdown card without the marks of its hard breaks.
function unbroken(text: string): string[] {
  const lines = text.split("\n");
  const joined = joins(lines, true);
  // An odd run of backslashes ends in the break mark; an even run is typed text.
  return lines.map((line, i) => (joined[i] && /(?<!\\)(?:\\\\)*\\$/.test(line) ? line.slice(0, -1) : line));
}

/** The stored text as the board shows it. */
export function toBoard(text: string, type: unknown): string {
  if (!isMarkdown(type)) return isRaw(text) ? text : showBreaks(text);
  const lines = unbroken(text);
  const code = codeLines(lines);
  const plain = (line: string): string =>
    line.replace(ESCAPE, (match, char?: string, _ticks?: string, name?: string) =>
      name ? ENTITIES[name] : (char ?? match),
    );
  return lines.map((line, i) => (code[i] ? line : plain(line))).join("\n");
}

/** What is typed on the board, as it is stored. A line that the edit left alone keeps its stored form. */
export function fromBoard(text: string, type: unknown, previous = ""): string {
  const markdown = isMarkdown(type);
  if (!markdown && isRaw(text)) return text;
  let lines = text.split("\n");
  if (markdown) {
    const stored = unbroken(previous);
    const kept = new Map(
      toBoard(previous, type)
        .split("\n")
        .map((line, i) => [line, stored[i]]),
    );
    lines = lines.map((line) => kept.get(line) ?? line);
  }
  const joined = joins(lines, markdown);
  return lines
    .map((line, i) => {
      if (!joined[i]) return line;
      if (!markdown) return `${line}<br>`;
      // A typed backslash at the end is escaped, so it stays text.
      return `${line.replace(/(?<!\\)(?:\\\\)*\\$/, "$&\\")}\\`;
    })
    .join("\n");
}
