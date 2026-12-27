/**
 * Org-style macros (`{{{name(arg1,arg2)}}}`) without `$tw`: name matching, argument splitting,
 * `$n` substitution, and lookup of definitions from global macro tiddlers and a tiddler's
 * `macros` field. Used by `macro-rule.ts` and `macro-widget.ts`.
 */

export const ORG_MACRO_TAG = "$:/tags/Macro/Org";
export const ORG_MACRO_PREFIX = "$:/org-macros/";
export const MAX_MACRO_DEPTH = 20;
export const MAX_MACRO_CALLS = 1000;

const NAME = /^[A-Za-z][\w-]*$/;

/** Minimal slice of `$tw.wiki` that the lookups need. */
export interface MacroWiki {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getGlobalCache<T>(name: string, init: () => T): T;
}

export const isOrgMacroName = (name: string): boolean => NAME.test(name);

/** Org macro arguments: split on commas, `\,` is a literal comma, each one trimmed. */
export const splitMacroArgs = (raw: string | undefined): string[] => {
  if (!raw?.trim()) return [];
  return raw.split(/(?<!\\),/).map((arg) => arg.replace(/\\,/g, ",").trim());
};

/** Replaces `$1`…`$n` with the arguments; a missing argument becomes empty text. */
export const substituteMacroArgs = (body: string, args: string[]): string =>
  body.replace(/\$(\d+)/g, (_, n: string) => args[Number(n) - 1] ?? "");

/** Reads a `macros` field: one `name: replacement text` per line. */
export const parseMacrosField = (field: unknown): Record<string, string> => {
  const macros: Record<string, string> = {};
  for (const line of String(field ?? "").split("\n")) {
    const colon = line.indexOf(":");
    const name = line.slice(0, colon).trim();
    if (colon > 0 && isOrgMacroName(name)) macros[name] = line.slice(colon + 1).trim();
  }
  return macros;
};

/** Global macros: tiddlers tagged `$:/tags/Macro/Org`, named by `macro-name` or `$:/org-macros/<name>`. */
export const orgMacroDefinitions = (wiki: MacroWiki): Record<string, string> =>
  wiki.getGlobalCache("tiddly-org-macros", () => {
    const macros: Record<string, string> = {};
    for (const title of wiki.filterTiddlers(`[all[shadows+tiddlers]tag[${ORG_MACRO_TAG}]]`)) {
      const fields = wiki.getTiddler(title)?.fields ?? {};
      const name = String(
        fields["macro-name"] ?? (title.startsWith(ORG_MACRO_PREFIX) ? title.slice(ORG_MACRO_PREFIX.length) : ""),
      );
      // .tid files end in a newline; kept, it would put a space after every inline expansion.
      if (isOrgMacroName(name)) macros[name] = String(fields.text ?? "").replace(/\n+$/, "");
    }
    return macros;
  });

/** Every name some tiddler defines, globally or in a `macros` field. */
export const orgMacroNames = (wiki: MacroWiki): Set<string> =>
  wiki.getGlobalCache("tiddly-org-macro-names", () => {
    const names = new Set(Object.keys(orgMacroDefinitions(wiki)));
    for (const title of wiki.filterTiddlers("[all[tiddlers]has[macros]]")) {
      for (const name of Object.keys(parseMacrosField(wiki.getTiddler(title)?.fields.macros))) names.add(name);
    }
    return names;
  });

/** The replacement text of `name` for tiddler `title`: its own `macros` field first, then globals. */
export const resolveOrgMacro = (wiki: MacroWiki, name: string, title: string | undefined): string | undefined => {
  const local = parseMacrosField(title ? wiki.getTiddler(title)?.fields.macros : undefined);
  if (Object.hasOwn(local, name)) return local[name];
  const globals = orgMacroDefinitions(wiki);
  return Object.hasOwn(globals, name) ? globals[name] : undefined;
};
