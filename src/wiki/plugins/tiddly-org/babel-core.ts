// Org-babel style code blocks in Markdown, wikitext and Org tiddlers. Pure text helpers: find fenced
// blocks (```lang :header args), parse header args, expand :var values and write results
// back as a ```results block right after the code block. babel-org.ts has the Org forms of both.
// Running is the caller's job.
//
// Results are the output (stdout) unless the block has `:results value` or `:results silent`.
// Filter `:var` values are the result titles joined by newlines.

import { findOrgBlocks, writeOrgResults } from "./babel-org";

export const BABEL_LANGUAGES = ["sh", "bash", "python", "node", "filter"] as const;
export type BabelLanguage = (typeof BABEL_LANGUAGES)[number];

export type VarRef =
  | { kind: "literal"; value: string }
  | { kind: "field"; title: string; field: string }
  | { kind: "filter"; filter: string }
  | { kind: "block"; name: string };

export type HeaderArgs = {
  results: { mode: "output" | "value" | "silent"; insert: "replace" | "append" };
  vars: { name: string; ref: VarRef }[];
  dir?: string;
  /** Blocks of one session and language run in one process, which stays open. */
  session?: string;
  timeoutMs?: number;
  name?: string;
};

export type ResultsBlock = { start: number; end: number; text: string };

export type CodeBlock = {
  /** Position among the babel blocks of the text. */
  index: number;
  lang: BabelLanguage;
  headerArgs: string;
  code: string;
  /** Offsets of the code block, from the opening fence to the end of the closing fence. */
  start: number;
  end: number;
  /** What a new line of the same list item or quote starts with. */
  prefix: string;
  /** In an Org note only: the block's `#+NAME:`, or "". */
  orgName?: string;
  results?: ResultsBlock;
};

type Fence = {
  info: string;
  body: string;
  start: number;
  end: number;
  prefix: string;
  /** Ids of the quotes and list items around the fence. */
  container: string;
};

const isBabelLanguage = (lang: string): lang is BabelLanguage => (BABEL_LANGUAGES as readonly string[]).includes(lang);

const ORG_NAMES: Record<string, string> = { js: "node", javascript: "node", shell: "sh" };

/** What runs a block marked `lang`, or undefined. Org has more names for a language than a Markdown fence. */
export const babelLanguage = (lang: string, type?: unknown): BabelLanguage | undefined => {
  const name = (type === "text/x-org" && ORG_NAMES[lang]) || lang;
  return isBabelLanguage(name) ? name : undefined;
};

/** An open quote, or a list item whose text starts `width` columns into its parent. */
type Container = { id: number; width?: number };

/** A place in a line: `col` is the column of `line[i]`. `at` is what the containers took, less when a tab is cut. */
type Position = { i: number; col: number; at: number };

const LIST_MARKER = /^(?:[-+*]|\d{1,9}[.)])(?=\s|$)/;
const THEMATIC_BREAK = /^([-*_])(?:[ \t]*\1){2,}\s*$/;

/** The column after `text`, which starts at column `at`. Tab stops are four columns apart, as in Markdown. */
const columnAfter = (text: string, at = 0): number => {
  for (const char of text) at += char === "\t" ? 4 - (at % 4) : 1;
  return at;
};

/** The first character from `pos` that is no space or tab, and the columns of indent before it. */
const indentOf = (line: string, pos: Position) => {
  const j = pos.i + /^[ \t]*/.exec(line.slice(pos.i))![0].length;
  const col = columnAfter(line.slice(pos.i, j), pos.col);
  return { j, col, indent: col - pos.at };
};

/** Takes up to `width` columns of indent. */
const skip = (line: string, pos: Position, width: number): Position => {
  let { i, col } = pos;
  while (col - pos.at < width && (line[i] === " " || line[i] === "\t")) col = columnAfter(line[i++], col);
  return { i, col, at: Math.min(col, pos.at + width) };
};

/** The position inside the quote that starts at `pos`, or undefined. */
const enterQuote = (line: string, pos: Position): Position | undefined => {
  const { j, col, indent } = indentOf(line, pos);
  if (indent > 3 || line[j] !== ">") return undefined;
  return skip(line, { i: j + 1, col: col + 1, at: col + 1 }, 1);
};

/** How many of the open containers `line` goes on with, and where its text starts inside them. */
const enter = (line: string, stack: Container[]) => {
  let pos: Position = { i: 0, col: 0, at: 0 };
  let matched = 0;
  for (const { width } of stack) {
    let next: Position | undefined;
    if (width === undefined) next = enterQuote(line, pos);
    else {
      const { j, indent } = indentOf(line, pos);
      // A blank line does not end a list item.
      if (indent >= width || !line.slice(j).trim()) next = skip(line, pos, width);
    }
    if (!next) break;
    pos = next;
    matched++;
  }
  return { matched, pos };
};

/** All closed ``` fences in order, in list items and quotes too. */
const scanFences = (text: string): Fence[] => {
  const fences: Fence[] = [];
  const lines: { start: number; end: number; text: string }[] = [];
  let at = 0;
  for (const line of text.split("\n")) {
    lines.push({ start: at, end: at + line.length, text: line });
    at += line.length + 1;
  }
  const stack: Container[] = [];
  let id = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].text;
    let { matched, pos } = enter(line, stack);
    stack.length = matched;
    // Open the quotes and list items that start on this line.
    for (;;) {
      const quote = enterQuote(line, pos);
      if (quote) {
        stack.push({ id: id++ });
        pos = quote;
        continue;
      }
      const { j, col, indent } = indentOf(line, pos);
      const rest = line.slice(j);
      const marker = indent <= 3 && !THEMATIC_BREAK.test(rest) && LIST_MARKER.exec(rest)?.[0];
      if (!marker) break;
      const after = { i: j + marker.length, col: col + marker.length, at: col + marker.length };
      const space = indentOf(line, after);
      // Nothing, or an indented block, after the marker: the item's text starts one column after it.
      const width = line.slice(space.j).trim() && space.indent <= 4 ? space.indent : 1;
      stack.push({ id: id++, width: after.at + width - pos.at });
      pos = skip(line, after, width);
    }
    const { j, indent } = indentOf(line, pos);
    const open = /^(`{3,})([^`]*)$/.exec(line.slice(j));
    // Four or more columns of indent make an indented block that only shows a fence.
    if (!open || indent > 3) continue;
    const [, ticks, info] = open;
    const close = new RegExp(`^\`{${ticks.length},}\\s*$`);
    const body: string[] = [];
    let closed = false;
    let k = i + 1;
    for (; k < lines.length; k++) {
      const next = lines[k].text;
      const inside = enter(next, stack);
      if (inside.matched < stack.length) break;
      const first = indentOf(next, inside.pos);
      closed = first.indent <= 3 && close.test(next.slice(first.j));
      if (closed) break;
      const from = skip(next, inside.pos, indent);
      body.push(" ".repeat(from.col - from.at) + next.slice(from.i));
    }
    if (!closed) {
      // Left open: at the top level nothing after it is a fence, but a list or quote ends by itself.
      if (!stack.length) break;
      i = k - 1;
      continue;
    }
    fences.push({
      info: info.trim(),
      body: body.join("\n"),
      start: lines[i].start,
      end: lines[k].end,
      // Tabs and quote markers stay, list markers turn into spaces, so that results get the indent of their block.
      // Markdown drops one space after a quote marker, so a bare one gets a space of its own.
      prefix: line
        .slice(0, j)
        .replace(/[^\s>]/g, " ")
        .replace(/>$/, "> "),
      container: stack.map((c) => c.id).join(),
    });
    i = k;
  }
  return fences;
};

/** Only blank lines of the same list item or quote lie between the two fences. */
const follows = (text: string, fence: Fence, next: Fence) =>
  next.container === fence.container &&
  text
    .slice(fence.end, next.start)
    .split("\n")
    .slice(1, -1)
    .every((line) => /^[\s>]*$/.test(line) && line.split(">").length <= fence.prefix.split(">").length);

/** The blocks that can run. `type` is the tiddler's type, which says how its text marks them. */
export const findCodeBlocks = (text: string, type?: unknown): CodeBlock[] => {
  if (type === "text/x-org")
    return findOrgBlocks(text)
      .flatMap(({ name, ...block }) => {
        const lang = babelLanguage(block.lang, type);
        return lang ? [{ ...block, lang, orgName: name }] : [];
      })
      .map((block, index) => ({ ...block, index }));
  const fences = scanFences(text);
  const blocks: CodeBlock[] = [];
  fences.forEach((fence, i) => {
    const [lang = "", ...rest] = fence.info.split(/\s+/);
    if (!isBabelLanguage(lang)) return;
    const next = fences[i + 1];
    const attached = next && next.info === "results" && follows(text, fence, next);
    blocks.push({
      index: blocks.length,
      lang,
      headerArgs: rest.join(" "),
      code: fence.body,
      start: fence.start,
      end: fence.end,
      prefix: fence.prefix,
      results: attached ? { start: next.start, end: next.end, text: next.body } : undefined,
    });
  });
  return blocks;
};

/** Splits on whitespace outside quotes and brackets. */
const tokenize = (raw: string): string[] => {
  const tokens: string[] = [];
  let current = "";
  let depth = 0;
  let quoted = false;
  for (const char of raw) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === "[") depth++;
    else if (!quoted && char === "]") depth = Math.max(0, depth - 1);
    if (/\s/.test(char) && !quoted && depth === 0) {
      if (current) tokens.push(current);
      current = "";
    } else current += char;
  }
  if (current) tokens.push(current);
  return tokens;
};

const parseVarRef = (value: string): VarRef => {
  const linked = /^\[\[([^\]]+)\]\]!(.+)$/.exec(value);
  if (linked) return { kind: "field", title: linked[1], field: linked[2] };
  if (value.startsWith("[")) return { kind: "filter", filter: value };
  if (value.startsWith("#")) return { kind: "block", name: value.slice(1) };
  if (value.startsWith('"') && value.endsWith('"') && value.length > 1) {
    return { kind: "literal", value: value.slice(1, -1) };
  }
  const bang = value.lastIndexOf("!");
  if (bang > 0 && bang < value.length - 1) {
    return {
      kind: "field",
      title: value.slice(0, bang),
      field: value.slice(bang + 1),
    };
  }
  return { kind: "literal", value };
};

export const parseHeaderArgs = (raw: string): HeaderArgs => {
  const args: HeaderArgs = {
    results: { mode: "output", insert: "replace" },
    vars: [],
  };
  const tokens = tokenize(raw);
  for (let i = 0; i < tokens.length; i++) {
    const key = tokens[i];
    const values: string[] = [];
    while (i + 1 < tokens.length && !tokens[i + 1].startsWith(":")) values.push(tokens[++i]);
    if (key === ":results") {
      for (const value of values) {
        if (value === "output" || value === "value" || value === "silent") args.results.mode = value;
        else if (value === "replace" || value === "append") args.results.insert = value;
        else throw new Error(`:results ${value} is not supported (use output, value, silent, replace or append)`);
      }
    } else if (key === ":var") {
      for (const value of values) {
        const match = /^([A-Za-z_]\w*)=(.+)$/s.exec(value);
        if (!match) throw new Error(`bad :var ${value} (expected name=value)`);
        args.vars.push({ name: match[1], ref: parseVarRef(match[2]) });
      }
      if (values.length === 0) throw new Error(":var needs name=value");
    } else if (key === ":dir") args.dir = values.join(" ");
    else if (key === ":session") args.session = values[0] === "none" ? undefined : (values[0] ?? "default");
    else if (key === ":timeout") args.timeoutMs = Number(values[0]) * 1000;
    else if (key === ":name") args.name = values[0];
  }
  return args;
};

export type VarContext = {
  getField: (title: string, field: string) => string | undefined;
  filter: (filter: string) => string[];
};

/** Resolves :var references; `#name` reads the results of the block with `:name name`. */
export const resolveVars = (vars: HeaderArgs["vars"], blocks: CodeBlock[], ctx: VarContext): Record<string, string> => {
  const resolved: Record<string, string> = {};
  for (const { name, ref } of vars) {
    if (ref.kind === "literal") resolved[name] = ref.value;
    else if (ref.kind === "filter") resolved[name] = ctx.filter(ref.filter).join("\n");
    else if (ref.kind === "field") {
      const value = ctx.getField(ref.title, ref.field);
      if (value === undefined) throw new Error(`:var ${name}: ${ref.title}!${ref.field} not found`);
      resolved[name] = value;
    } else {
      const source = blocks.find((block) => (safeArgs(block.headerArgs)?.name ?? block.orgName) === ref.name);
      if (!source?.results) throw new Error(`:var ${name}: no results for block #${ref.name} (missing)`);
      resolved[name] = source.results.text;
    }
  }
  return resolved;
};

const safeArgs = (raw: string): HeaderArgs | undefined => {
  try {
    return parseHeaderArgs(raw);
  } catch {
    return undefined;
  }
};

const shellQuote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;

/** Prepends one assignment per var in the block's language. Filter blocks get vars as TW variables instead. */
export const expandVars = (lang: BabelLanguage, code: string, vars: Record<string, string>): string => {
  const lines = Object.entries(vars).map(([name, value]) => {
    if (lang === "sh" || lang === "bash") return `${name}=${shellQuote(value)}`;
    if (lang === "python") return `${name} = ${JSON.stringify(value)}`;
    if (lang === "node") return `const ${name} = ${JSON.stringify(value)};`;
    return undefined;
  });
  const prelude = lines.filter((line) => line !== undefined);
  return prelude.length ? `${prelude.join("\n")}\n${code}` : code;
};

const resultsFence = (output: string, prefix: string) => {
  const longest = Math.max(0, ...(output.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}results\n${output ? `${output}\n` : ""}${fence}`
    .split("\n")
    .map((line) => (line ? prefix + line : prefix.trimEnd()))
    .join("\n");
};

/** Writes `output` (one trailing newline dropped) as the block's results. */
export const writeResults = (
  text: string,
  block: CodeBlock,
  output: string,
  insert: HeaderArgs["results"]["insert"],
): string => {
  let body = output.replace(/\n$/, "");
  if (insert === "append" && block.results?.text) body = body ? `${block.results.text}\n${body}` : block.results.text;
  if (block.orgName !== undefined) return writeOrgResults(text, { ...block, name: block.orgName }, body);
  if (block.results) {
    return text.slice(0, block.results.start) + resultsFence(body, block.prefix) + text.slice(block.results.end);
  }
  const blank = block.prefix.trimEnd();
  return `${text.slice(0, block.end)}\n${blank}\n${resultsFence(body, block.prefix)}${text.slice(block.end)}`;
};
