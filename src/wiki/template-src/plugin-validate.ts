/**
 * Static checks on a plugin pack, run by the agent's `plugin_validate` tool. Nothing here
 * runs the pack's code: JavaScript is only compiled.
 */

import { isReservedSlug, RESERVED_SLUG, RESERVED_MESSAGE } from "./plugin-write";

type Fields = Record<string, string>;

export interface Finding {
  tiddler: string;
  message: string;
}

export interface Validation {
  /** False when there is at least one error. Warnings and risks do not block. */
  ok: boolean;
  errors: Finding[];
  warnings: Finding[];
  /** What the pack can do. Empty here: the app adds what its scanner (`src/lib/plugin-scan`) finds. */
  risks: Finding[];
}

const USER_NAMESPACE = "$:/plugins/user/";
export const PROTECTED_PREFIXES = [
  "$:/boot/",
  "$:/core/modules/",
  "$:/plugins/tauri-shim/",
  `$:/plugins/${RESERVED_SLUG}`,
  "$:/config/Plugins/Disabled/",
  "$:/config/Tiddly/PluginApprovals/",
  "$:/plugins/tiddlywiki/tiddlyweb",
];
const KNOWN_MODULE_TYPES = new Set([
  "allfilteroperator",
  "animation",
  "bitmapeditoroperation",
  "command",
  "config",
  "filteroperator",
  "filterrunprefix",
  "global",
  "info",
  "isfilteroperator",
  "library",
  "macro",
  "parser",
  "route",
  "startup",
  "storyview",
  "texteditoroperation",
  "tiddlerdeserializer",
  "tiddlerfield",
  "tiddlermethod",
  "upgrader",
  "utils",
  "utils-browser",
  "widget",
  "wikimethod",
  "wikirule",
]);

const isModule = (fields: Fields) =>
  typeof fields["module-type"] === "string" || fields.type === "application/javascript";
const isWikitext = (fields: Fields) => !fields.type || fields.type === "text/vnd.tiddlywiki";

const exportedNames = (code: string) => {
  const names = new Set<string>();
  for (const match of code.matchAll(/exports\s*\[\s*["']([^"']+)["']\s*\]\s*=/g)) names.add(match[1]);
  for (const match of code.matchAll(/exports\.([A-Za-z_$][\w$]*)\s*=/g)) names.add(match[1]);
  return names;
};

const syntaxError = (code: string): string | null => {
  try {
    // Compiles only: the function is never called.
    new Function("module", "exports", "require", "$tw", code);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

export const validatePack = (fields: Fields, coreWidgets: string[]): Validation => {
  const title = fields.title ?? "";
  const errors: Finding[] = [];
  const warnings: Finding[] = [];
  const done = (): Validation => ({ ok: errors.length === 0, errors, warnings, risks: [] });

  if (!/^\$:\/plugins\/user\/[a-z0-9][a-z0-9-]*$/.test(title)) {
    errors.push({ tiddler: title, message: "Agent-written plugins must be titled $:/plugins/user/<slug>." });
  }
  if (isReservedSlug(title.slice(USER_NAMESPACE.length))) errors.push({ tiddler: title, message: RESERVED_MESSAGE });
  let tiddlers: Record<string, Fields>;
  try {
    tiddlers = (JSON.parse(fields.text ?? "") as { tiddlers: Record<string, Fields> }).tiddlers;
    if (!tiddlers || typeof tiddlers !== "object") throw new Error("no tiddlers");
  } catch {
    errors.push({ tiddler: title, message: "The plugin body is not JSON with a tiddlers object." });
    return done();
  }

  const entries = Object.entries(tiddlers).sort(([a], [b]) => a.localeCompare(b));
  const widgets = new Set(coreWidgets);
  for (const [, innerFields] of entries) {
    if (innerFields["module-type"] === "widget")
      exportedNames(innerFields.text ?? "").forEach((name) => widgets.add(name));
  }

  for (const [inner, innerFields] of entries) {
    const text = innerFields.text ?? "";
    if (PROTECTED_PREFIXES.some((prefix) => inner.startsWith(prefix))) {
      errors.push({ tiddler: inner, message: "Overrides a protected tiddler." });
      continue;
    }
    if (inner.startsWith(USER_NAMESPACE) && !inner.startsWith(`${title}/`)) {
      errors.push({ tiddler: inner, message: "Overrides another user plugin's tiddler." });
      continue;
    }
    if (isModule(innerFields)) {
      const moduleType = innerFields["module-type"];
      if (moduleType && !KNOWN_MODULE_TYPES.has(moduleType)) {
        warnings.push({ tiddler: inner, message: `Unknown module-type "${moduleType}".` });
      }
      const failure = syntaxError(text);
      if (failure) errors.push({ tiddler: inner, message: `JavaScript syntax error: ${failure}` });
    } else if (isWikitext(innerFields)) {
      const used = new Set([...text.matchAll(/<\$([\w-]+)/g)].map((match) => match[1]));
      for (const name of used) {
        if (!widgets.has(name)) {
          errors.push({ tiddler: inner, message: `Uses <$${name}>, but no widget module exports "${name}".` });
        }
      }
    }
  }
  return done();
};
