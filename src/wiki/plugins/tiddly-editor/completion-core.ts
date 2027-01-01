// What completion of HTML and wikitext source shares: the names, an option, and the tag around the caret.

export interface Call {
  name: string;
  params: string[];
}

/** The names that the wiki knows. Each is read only when the caret is where it can stand. */
export interface Names {
  /** Macros, procedures, functions and other variables. */
  calls(): Call[];
  /** Widgets, without the `$`. */
  widgets(): string[];
  attributes(widget: string): string[];
  operators(): string[];
  titles(): string[];
}

export interface Completion {
  label: string;
  /** Takes the place of the text between `from` and `to`. */
  insert: string;
  /** Where the caret goes in `insert`. */
  caret: number;
}

export interface Completions {
  from: number;
  to: number;
  options: Completion[];
}

/** The start of a name before the caret, and what it can become. */
export interface Typed {
  typed: string;
  options: Completion[];
}

const MAX_OPTIONS = 50;

/** Inserts `name` and then `tail`, with the caret at the `|` in the tail, or after it. */
export const option = (label: string, name: string, tail = ""): Completion => {
  const at = tail.indexOf("|");
  return { label, insert: name + tail.replace("|", ""), caret: name.length + (at < 0 ? tail.length : at) };
};

/** The names with the typed text in them, those that start with it first, else in the order given. */
export const matching = <T>(items: T[], typed: string, nameOf: (item: T) => string): T[] => {
  const query = typed.toLowerCase();
  const at = (item: T) => nameOf(item).toLowerCase().indexOf(query);
  return items
    .filter((item) => at(item) >= 0)
    .sort((a, b) => Number(at(a) > 0) - Number(at(b) > 0))
    .slice(0, MAX_OPTIONS);
};

/** The tag around the end of `before`: its name, its closed attributes, and the value that is still open. */
export const openTag = (before: string) => {
  for (let at = before.lastIndexOf("<"); at >= 0; at = at ? before.lastIndexOf("<", at - 1) : -1) {
    const match = /^<(\$?[A-Za-z][\w$.-]*)(?=\s)/.exec(before.slice(at, at + 80));
    if (!match) continue;
    const rest = before.slice(at + match[0].length);
    const attributes = rest.replace(/"""[^]*?"""|"[^"]*"|'[^']*'|<<[^<>]*>>|\{\{[^{}]*\}\}/g, (value) =>
      " ".repeat(value.length),
    );
    const open = /["']/.exec(attributes);
    if (/[<>]/.test(attributes.slice(0, open?.index))) return null;
    const value = open && {
      attribute: /([\w$.-]+)\s*=\s*$/.exec(attributes.slice(0, open.index))?.[1] ?? "",
      text: rest.slice(open.index).replace(/^("""|["'])/, ""),
    };
    return { name: match[1], attributes, value };
  }
  return null;
};
