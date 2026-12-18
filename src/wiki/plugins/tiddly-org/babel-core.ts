// Org-babel style code blocks in Markdown/wikitext tiddlers. Pure text helpers: find fenced
// blocks (```lang :header args), parse header args, expand :var values and write results
// back as a ```results block right after the code block. Running is the caller's job.
//
// `:results value` (the value of the last expression) is not supported: only `output`
// (stdout) and `silent`. Filter `:var` values are the result titles joined by newlines.

export const BABEL_LANGUAGES = [
  "sh",
  "bash",
  "python",
  "node",
  "filter",
] as const;
export type BabelLanguage = (typeof BABEL_LANGUAGES)[number];

export type VarRef =
  | { kind: "literal"; value: string }
  | { kind: "field"; title: string; field: string }
  | { kind: "filter"; filter: string }
  | { kind: "block"; name: string };

export type HeaderArgs = {
  results: { mode: "output" | "silent"; insert: "replace" | "append" };
  vars: { name: string; ref: VarRef }[];
  dir?: string;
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
  results?: ResultsBlock;
};

type Fence = { info: string; body: string; start: number; end: number };

const isBabelLanguage = (lang: string): lang is BabelLanguage =>
  (BABEL_LANGUAGES as readonly string[]).includes(lang);

/** All closed ``` fences in order. */
const scanFences = (text: string): Fence[] => {
  const fences: Fence[] = [];
  const lines: { start: number; end: number; text: string }[] = [];
  let at = 0;
  for (const line of text.split("\n")) {
    lines.push({ start: at, end: at + line.length, text: line });
    at += line.length + 1;
  }
  for (let i = 0; i < lines.length; i++) {
    const open = /^(`{3,})([^`]*)$/.exec(lines[i].text);
    if (!open) continue;
    const close = new RegExp(`^\`{${open[1].length},}\\s*$`);
    const j = lines.findIndex((line, k) => k > i && close.test(line.text));
    if (j < 0) break;
    fences.push({
      info: open[2].trim(),
      body: lines
        .slice(i + 1, j)
        .map((line) => line.text)
        .join("\n"),
      start: lines[i].start,
      end: lines[j].end,
    });
    i = j;
  }
  return fences;
};

export const findCodeBlocks = (text: string): CodeBlock[] => {
  const fences = scanFences(text);
  const blocks: CodeBlock[] = [];
  fences.forEach((fence, i) => {
    const [lang = "", ...rest] = fence.info.split(/\s+/);
    if (!isBabelLanguage(lang)) return;
    const next = fences[i + 1];
    const attached =
      next &&
      next.info === "results" &&
      text.slice(fence.end, next.start).trim() === "";
    blocks.push({
      index: blocks.length,
      lang,
      headerArgs: rest.join(" "),
      code: fence.body,
      start: fence.start,
      end: fence.end,
      results: attached
        ? { start: next.start, end: next.end, text: next.body }
        : undefined,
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
    while (i + 1 < tokens.length && !tokens[i + 1].startsWith(":"))
      values.push(tokens[++i]);
    if (key === ":results") {
      for (const value of values) {
        if (value === "output" || value === "silent") args.results.mode = value;
        else if (value === "replace" || value === "append")
          args.results.insert = value;
        else
          throw new Error(
            `:results ${value} is not supported (use output, silent, replace or append)`,
          );
      }
    } else if (key === ":var") {
      for (const value of values) {
        const match = /^([A-Za-z_]\w*)=(.+)$/s.exec(value);
        if (!match) throw new Error(`bad :var ${value} (expected name=value)`);
        args.vars.push({ name: match[1], ref: parseVarRef(match[2]) });
      }
      if (values.length === 0) throw new Error(":var needs name=value");
    } else if (key === ":dir") args.dir = values.join(" ");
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
export const resolveVars = (
  vars: HeaderArgs["vars"],
  blocks: CodeBlock[],
  ctx: VarContext,
): Record<string, string> => {
  const resolved: Record<string, string> = {};
  for (const { name, ref } of vars) {
    if (ref.kind === "literal") resolved[name] = ref.value;
    else if (ref.kind === "filter")
      resolved[name] = ctx.filter(ref.filter).join("\n");
    else if (ref.kind === "field") {
      const value = ctx.getField(ref.title, ref.field);
      if (value === undefined)
        throw new Error(`:var ${name}: ${ref.title}!${ref.field} not found`);
      resolved[name] = value;
    } else {
      const source = blocks.find(
        (block) => safeArgs(block.headerArgs)?.name === ref.name,
      );
      if (!source?.results)
        throw new Error(
          `:var ${name}: no results for block #${ref.name} (missing)`,
        );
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
export const expandVars = (
  lang: BabelLanguage,
  code: string,
  vars: Record<string, string>,
): string => {
  const lines = Object.entries(vars).map(([name, value]) => {
    if (lang === "sh" || lang === "bash") return `${name}=${shellQuote(value)}`;
    if (lang === "python") return `${name} = ${JSON.stringify(value)}`;
    if (lang === "node") return `const ${name} = ${JSON.stringify(value)};`;
    return undefined;
  });
  const prelude = lines.filter((line) => line !== undefined);
  return prelude.length ? `${prelude.join("\n")}\n${code}` : code;
};

const resultsFence = (output: string) => {
  const longest = Math.max(
    0,
    ...(output.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}results\n${output ? `${output}\n` : ""}${fence}`;
};

/** Writes `output` (one trailing newline dropped) as the block's results. */
export const writeResults = (
  text: string,
  block: CodeBlock,
  output: string,
  insert: HeaderArgs["results"]["insert"],
): string => {
  let body = output.replace(/\n$/, "");
  if (block.results) {
    if (insert === "append" && block.results.text)
      body = body ? `${block.results.text}\n${body}` : block.results.text;
    return (
      text.slice(0, block.results.start) +
      resultsFence(body) +
      text.slice(block.results.end)
    );
  }
  return `${text.slice(0, block.end)}\n\n${resultsFence(body)}${text.slice(block.end)}`;
};
