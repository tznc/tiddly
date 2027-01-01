// What can be typed at the caret in TiddlyWiki's own syntax: pragmas, filters, macro calls, and links to notes.
import { type Call, matching, type Names, openTag, option, type Typed } from "./completion-core";

const PRAGMAS = ["define", "function", "import", "parameters", "procedure", "rules", "whitespace", "widget"];
const DEFINITION_RE = /^[ \t]*\\(?:define|function|procedure|widget)\s+([^\s(]+)\(((?:"[^"]*"|'[^']*'|[^"')])*)\)/gm;

const paramNames = (source: string): string[] =>
  [...source.matchAll(/([^\s,:="']+)\s*(?:[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,]*))?/g)].map((match) => match[1]);

/** What the pragmas in `text` define. */
export const definedIn = (text: string): Call[] =>
  [...text.matchAll(DEFINITION_RE)].map(([, name, params]) => ({ name, params: paramNames(params) }));

/** Where a filter stands at its end: in the name of an operator, or in an operand between `open` and its end. */
const filterEnd = (filter: string) => {
  const closers: Record<string, string> = { "[": "]", "<": ">", "{": "}" };
  let start = -1;
  let operand: { open: string; operator: string } | null = null;
  for (let i = 0; i < filter.length; i++) {
    const char = filter[i];
    if (start < 0) {
      if (char === "[") start = i + 1;
    } else if (operand) {
      if (char !== closers[operand.open]) continue;
      operand = null;
      start = i + 1;
    } else if (closers[char]) {
      operand = { open: char, operator: filter.slice(start, i).replace(/^[!,]+/, "") };
      start = i + 1;
    } else if (char === "]") {
      start = -1;
    }
  }
  return start < 0 ? null : { typed: filter.slice(start), operand };
};

const completeFilter = (filter: string, after: string, names: Names, calls: () => Call[]) => {
  const end = filterEnd(filter);
  if (!end) return null;
  const { operand } = end;
  if (!operand) {
    const typed = end.typed.replace(/^[!,]+/, "");
    const tail = /^[[<{]/.test(after) ? "" : "[|]";
    return { typed, options: matching(names.operators(), typed, String).map((name) => option(name, name, tail)) };
  }
  if (operand.open === "<") {
    const tail = after.startsWith(">") ? "" : ">";
    const found = matching(calls(), end.typed, ({ name }) => name);
    return { typed: end.typed, options: found.map(({ name }) => option(name, name, tail)) };
  }
  // `[[title]]` has no operator.
  if (operand.open !== "[" || !/^(title|tag|tagging|)$/.test(operand.operator)) return null;
  const tail = after.startsWith("]") ? "" : "]";
  const found = matching(names.titles(), end.typed, String);
  return { typed: end.typed, options: found.map((title) => option(title, title, tail)) };
};

/** Null where the caret is in none of these. */
export const completeWikitext = (text: string, caret: number, names: Names): Typed | null => {
  const before = text.slice(0, caret);
  const after = text.slice(caret);
  const calls = () => {
    const own = definedIn(text);
    return [...own, ...names.calls().filter(({ name }) => !own.some((call) => call.name === name))];
  };

  const pragma = /(?:^|\n)\\(\w*)$/.exec(before);
  if (pragma) {
    const body = (name: string) => (/^(define|function|procedure|widget)$/.test(name) ? " |()\n\n\\end" : " ");
    const found = matching(PRAGMAS, pragma[1], String);
    return { typed: pragma[1], options: found.map((name) => option(`\\${name}`, name, body(name))) };
  }

  const inlineFilter = /\{\{\{((?:(?!\}\}\})[^])*)$/.exec(before);
  if (inlineFilter) return completeFilter(inlineFilter[1], after, names, calls);

  const tag = openTag(before);
  if (tag?.value) {
    const isFilter = /filter$/i.test(tag.value.attribute);
    return isFilter ? completeFilter(tag.value.text, after, names, calls) : null;
  }

  const macro = /(?:^|[^<])<<([^\s<>"']*)$/.exec(before);
  if (macro) {
    const closed = /^[^<\n]*>>/.test(after);
    const end = (call: Call) => (closed ? "" : call.params.length ? " |>>" : ">>");
    const found = matching(calls(), macro[1], ({ name }) => name);
    return { typed: macro[1], options: found.map((call) => option(call.name, call.name, end(call))) };
  }
  const args = /(?:^|[^<])<<([^\s<>]+)\s((?:"[^"]*"|'[^']*'|[^"'<>])*)$/.exec(before);
  if (args) {
    const typed = /(?:^|\s)([\w$-]*)$/.exec(args[2])?.[1];
    if (typed === undefined) return null;
    const params = calls().find(({ name }) => name === args[1])?.params ?? [];
    const free = params.filter((name) => !new RegExp(`(?:^|\\s)${name.replace(/\W/g, "\\$&")}\\s*[:=]`).test(args[2]));
    return { typed, options: matching(free, typed, String).map((name) => option(name, name, ':"|"')) };
  }

  for (const [start, close] of [
    [/\{\{([^{}|\n]*)$/, "}}"],
    [/\[\[(?:[^[\]\n|]*\|)?([^[\]\n|]*)$/, "]]"],
  ] as const) {
    const typed = start.exec(before)?.[1];
    if (typed === undefined) continue;
    const tail = after.split("\n", 1)[0].includes(close) ? "" : close;
    return { typed, options: matching(names.titles(), typed, String).map((title) => option(title, title, tail)) };
  }

  return null;
};
