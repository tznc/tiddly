// Code blocks of `text/x-org` notes: finds `#+BEGIN_SRC` blocks and writes `#+RESULTS:`, in the
// forms that Emacs reads and writes. Running them is the same as for a Markdown note.

type Line = { start: number; end: number; text: string };

export type OrgBlock = {
  lang: string;
  /** Those of the file, of the block's first line and of the `#+HEADER:` lines above it, in that order. */
  headerArgs: string;
  code: string;
  start: number;
  end: number;
  prefix: string;
  /** `#+NAME:` above the block, or "". */
  name: string;
  results?: { start: number; end: number; text: string };
};

const BEGIN = /^[ \t]*#\+begin_(\S+)(.*)$/i;
const FILE_ARGS = /^header-args(?::([^\s+]+))?(\+)?[ \t]+(.*)$/i;
const DRAWER = /^[ \t]*:[\w-]+:[ \t]*$/;
const PLANNING = /^[ \t]*(?:SCHEDULED|DEADLINE|CLOSED):/;
const RESULTS = /^[ \t]*#\+results(?:\[[^\]]*\])?:/i;
const FIXED = /^[ \t]*:(?: (.*))?$/;
const TABLE = /^[ \t]*\|/;
const LINK = /^[ \t]*\[\[[^\]]+\](?:\[[^\]]+\])?\][ \t]*$/;
/** Blocks whose text is shown as it is, or not at all. The others can hold code blocks. */
const OPAQUE = ["src", "example", "comment", "export", "verse"];

const linesOf = (text: string): Line[] => {
  let start = 0;
  return text.split("\n").map((raw) => {
    const line = { start, end: start + raw.replace(/\r$/, "").length, text: raw.replace(/\r$/, "") };
    start += raw.length + 1;
    return line;
  });
};

const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The line that closes the block or drawer opened on line `at`, or -1. A heading ends every open one. */
const closing = (lines: Line[], at: number): number => {
  const name = BEGIN.exec(lines[at].text)?.[1];
  const end = name ? new RegExp(`^[ \\t]*#\\+end_${escaped(name)}[ \\t]*$`, "i") : /^[ \t]*:end:[ \t]*$/i;
  for (let i = at + 1; i < lines.length && !/^\*+ /.test(lines[i].text); i++) if (end.test(lines[i].text)) return i;
  return -1;
};

/** The text of a block as Org reads it: no shared indent, no blank ends, no comma before `*` or `#+`. */
export const orgCode = (lines: string[]): string => {
  const body = [...lines];
  while (body.length && !body[0].trim()) body.shift();
  while (body.length && !body[body.length - 1].trim()) body.pop();
  const indent = Math.min(...body.filter((line) => line.trim()).map((line) => line.search(/\S/)));
  return body.map((line) => line.slice(indent).replace(/^([ \t]*,*),(\*|#\+)/, "$1$2")).join("\n");
};

/** The results after line `at`, blank lines between. Text that is no result of a run is left out. */
const resultsAfter = (lines: Line[], at: number): OrgBlock["results"] => {
  let head = at + 1;
  while (lines[head] && !lines[head].text.trim()) head++;
  if (!lines[head] || !RESULTS.test(lines[head].text)) return undefined;
  const first = head + 1;
  const run = (kind: RegExp) => {
    let last = head;
    while (lines[last + 1] && kind.test(lines[last + 1].text)) last++;
    return last;
  };
  const textOf = (from: number, to: number) => lines.slice(from, to).map((line) => line.text);
  const result = (last: number, text: string) => ({ start: lines[head].end, end: lines[last].end, text });
  const next = lines[first]?.text ?? "";
  if (/^[ \t]*#\+begin_(?!src\b)/i.test(next) || /^[ \t]*:results:[ \t]*$/i.test(next)) {
    const last = closing(lines, first);
    if (last > 0) return result(last, orgCode(textOf(first + 1, last)));
  }
  if (LINK.test(next)) return result(first, next.trim());
  const table = run(TABLE);
  const last = table > head ? table : run(FIXED);
  const body = lines
    .slice(first, last + 1)
    .map((line) => (table > head ? line.text.trim() : FIXED.exec(line.text)?.[1]));
  return result(last, body.map((line) => line ?? "").join("\n"));
};

export const findOrgBlocks = (text: string): OrgBlock[] => {
  const lines = linesOf(text);
  const blocks: OrgBlock[] = [];
  let name = "";
  // From `#+HEADER:` lines above the next block, and from `#+PROPERTY:` lines: for "" (every block) and by language.
  let header: string[] = [];
  const fileArgs: Record<string, string> = {};
  // Drawers belong right below a heading and its dates. Elsewhere the note shows what they hold.
  let drawers = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].text;
    const keyword = /^[ \t]*#\+(\w+):[ \t]*(.*?)[ \t]*$/.exec(line);
    if (keyword) {
      const key = keyword[1].toLowerCase();
      if (key === "name") name = keyword[2];
      if (key === "header" || key === "headers") header.push(keyword[2]);
      const [property, lang = "", add, args] = (key === "property" && FILE_ARGS.exec(keyword[2])) || [];
      if (property) fileArgs[lang] = add && fileArgs[lang] ? `${fileArgs[lang]} ${args}` : args;
      continue;
    }
    const named = name;
    const above = header;
    name = "";
    header = [];
    const drawer: boolean = drawers && DRAWER.test(line);
    drawers = drawer || /^\*+ /.test(line) || (drawers && PLANNING.test(line));
    const begin = BEGIN.exec(line);
    const kind = begin?.[1].toLowerCase() ?? "";
    if (!OPAQUE.includes(kind) && !drawer) continue;
    const last = closing(lines, i);
    if (last < 0) continue;
    if (begin && kind === "src") {
      const [, lang = "", rest = ""] = /^[ \t]+(\S+)(.*)$/.exec(begin[2]) ?? [];
      blocks.push({
        lang,
        // Before the first `:key` come switches such as -n, which only change how the code looks.
        headerArgs: [/(?:^|\s)(:\S.*)$/.exec(rest)?.[1].trim(), ...above].filter(Boolean).join(" "),
        code: orgCode(lines.slice(i + 1, last).map((line) => line.text)),
        start: lines[i].start,
        end: lines[last].end,
        prefix: line.slice(0, line.search(/\S/)),
        name: named,
        results: resultsAfter(lines, last),
      });
    }
    i = last;
  }
  // A later argument wins. A `#+PROPERTY:` line counts for the whole file, also for the blocks above it.
  return blocks.map((block) => ({
    ...block,
    headerArgs: [fileArgs[""], fileArgs[block.lang], block.headerArgs].filter(Boolean).join(" "),
  }));
};

export const writeOrgResults = (text: string, block: Omit<OrgBlock, "lang">, body: string): string => {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const output = body ? body.split("\n").map((line) => eol + block.prefix + (line ? `: ${line}` : ":")) : [];
  if (block.results) {
    const { start, end } = block.results;
    return text.slice(0, start) + output.join("") + text.slice(end);
  }
  const head = `${eol}${eol}${block.prefix}#+RESULTS:${block.name && ` ${block.name}`}`;
  const rest = text.slice(block.end);
  // Without a blank line, text right after the block would become part of the results.
  const gap = rest.trim() && !/^\r?\n[ \t]*\r?\n/.test(rest) ? eol : "";
  return text.slice(0, block.end) + head + output.join("") + gap + rest;
};
