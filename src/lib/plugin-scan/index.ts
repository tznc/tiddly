import { PROTECTED_PREFIXES } from "../../wiki/template-src/plugin-validate";
import { hostOf, type ScanContext, type ScanFinding, type ScanKind } from "./findings";
import { scanJavaScript } from "./javascript";
import { type MarkupType, scanMarkup } from "./markup";

type Fields = Record<string, unknown>;

export interface ScanLimits {
  /** Longest tiddler that is checked, in characters. */
  size: number;
  /** Longest time for the whole plugin, in milliseconds. */
  time: number;
}
const LIMITS: ScanLimits = { size: 4_000_000, time: 10_000 };
const MAX_DEPTH = 4;
/** Places reported for each kind in one tiddler: enough to look at, and hostile code cannot flood the list. */
const MAX_PLACES = 20;

const EXCERPT = 80;

/** JavaScript that a plugin may add beside TiddlyWiki's own without touching how the app starts, saves or syncs. */
const ADD_ONS = /^\$:\/core\/modules\/(?:editor|filter|macros|parsers|storyviews|utils|widgets)/;
const BUILT_IN = /^\$:\/(?:core$|library\/|plugins\/tauri-shim(?:\/|$))/;
/** Tiddly's own plugins. Their code is protected. A theme may restyle them. */
const TIDDLY = /^\$:\/plugins\/tiddly-[a-z-]+(?:\/(?:.*\.js|widgets))?$/;
const OTHERS = /^\$:\/(?:core|plugins|themes|languages)\//;
const TEMPORARY = /^\$:\/(?:state|temp|status|config)\//;
/** No JavaScript starts like this. CodeMirror's plugin keeps a stylesheet in a tiddler with a module type. */
const WIKITEXT_START = /^\s*(?:\\[a-tv-z]|<[a-z$])/;
const MARKUP = new Map<string, MarkupType>([
  ["", "wikitext"],
  ["text/vnd.tiddlywiki", "wikitext"],
  ["text/plain", "wikitext"],
  ["text/markdown", "wikitext"],
  ["text/x-markdown", "wikitext"],
  ["text/x-org", "wikitext"],
  ["text/html", "html"],
  ["image/svg+xml", "html"],
  ["text/css", "css"],
]);
const RAW_MARKUP = /\$:\/tags\/RawMarkup/;
const STARTUP_TAGS = /\$:\/tags\/(?:StartupAction|RawMarkup)/;

class OutOfTime extends Error {}

/** The parser reports code nested too deep for it as a syntax error, but a browser may still run that code. */
const whyUnread = (error: unknown) =>
  error instanceof SyntaxError && !/stack space/.test(error.message) ? "not valid JavaScript" : "too complex";

const isProtected = (title: string) =>
  BUILT_IN.test(title) ||
  TIDDLY.test(title) ||
  (PROTECTED_PREFIXES.some((prefix) => title.startsWith(prefix)) && !ADD_ONS.test(title));

const lineAt = (text: string, offset: number) => {
  let line = 1;
  for (let at = text.indexOf("\n"); at !== -1 && at < offset; at = text.indexOf("\n", at + 1)) line++;
  return line;
};

/** Lists what a plugin pack can do, without running it. What cannot be checked is reported as `unchecked`. */
export const scanPack = (fields: Fields, limits: Partial<ScanLimits> = {}): ScanFinding[] => {
  const { size, time } = { ...LIMITS, ...limits };
  const pack = String(fields.title ?? "");
  const findings: ScanFinding[] = [];
  const seen = new Set<string>();
  const places = new Map<string, number>();
  const end = Date.now() + time;
  let ticks = 0;

  const add = (kind: ScanKind, tiddler: string, detail?: string, text = "", offset = 0, line?: number) => {
    const place = `${kind}\n${tiddler}`;
    const count = places.get(place) ?? 0;
    if (count >= MAX_PLACES) return;
    const excerpt = text
      .slice(offset, offset + EXCERPT)
      .split("\n")[0]
      .trim();
    const finding = { kind, tiddler, line: line ?? lineAt(text, offset), excerpt, ...(detail ? { detail } : {}) };
    const key = `${place}\n${finding.line}\n${detail ?? excerpt}`;
    if (seen.has(key)) return;
    seen.add(key);
    places.set(place, count + 1);
    findings.push(finding);
  };
  const tick = () => {
    if (limits.time === 0 || (++ticks % 1024 === 0 && Date.now() > end)) throw new OutOfTime();
  };
  const isOwn = (title: string) => title.startsWith(`${pack}/`) || TEMPORARY.test(title);

  const scanText = (type: "javascript" | MarkupType, tiddler: string, text: string, depth: number, line?: number) => {
    const context: ScanContext = {
      report: (kind, offset, detail) => add(kind, tiddler, detail, text, offset, line),
      tick,
      isOwn,
      nested: (inner, code, offset) => {
        if (depth >= MAX_DEPTH) return add("unchecked", tiddler, "code inside code", text, offset, line);
        try {
          scanText(inner, tiddler, code, depth + 1, line ?? lineAt(text, offset));
        } catch (error) {
          if (error instanceof OutOfTime) throw error;
          add("unchecked", tiddler, whyUnread(error), text, offset, line);
        }
      },
    };
    if (type === "javascript") scanJavaScript(text, context);
    else scanMarkup(type, text, context);
  };

  const scanTiddler = (title: string, inner: Fields, depth: number) => {
    const text = typeof inner.text === "string" ? inner.text : "";
    const type = String(inner.type ?? "");
    const tags = String(inner.tags ?? "");
    const moduleType = inner["module-type"];
    const address = hostOf(String(inner._canonical_uri ?? ""));
    const report = (kind: ScanKind, detail?: string) => add(kind, title, detail);

    if (title !== pack && !title.startsWith(`${pack}/`)) {
      if (isProtected(title)) report("core");
      else if (OTHERS.test(title)) report("override");
    }
    if (moduleType === "syncadaptor" || moduleType === "saver") report("saving");
    if (moduleType === "startup" || STARTUP_TAGS.test(tags)) report("startup");
    if (text.length > size) return report("unchecked", "too large");

    if (address) report("network", address);
    // TiddlyWiki runs a plugin's module as JavaScript, whatever its type says.
    if (type === "application/javascript" || (moduleType !== undefined && !WIKITEXT_START.test(text))) {
      try {
        scanText("javascript", title, text, 0);
      } catch (error) {
        if (error instanceof OutOfTime) throw error;
        report("unchecked", whyUnread(error));
      }
    }
    if (inner["plugin-type"] || (type === "application/json" && /"tiddlers"\s*:/.test(text))) {
      if (depth >= MAX_DEPTH) report("unchecked", "too many plugins inside each other");
      else scanBody(title, text, depth + 1);
    }
    for (const [field, value] of Object.entries(inner)) {
      // Wikitext in any field can be shown or run.
      const markup = field === "text" ? MARKUP.get(type) : "wikitext";
      // Raw markup is put as HTML into the page of an exported wiki.
      if (markup && typeof value === "string") scanText(RAW_MARKUP.test(tags) ? "html" : markup, title, value, 0);
    }
  };

  const scanBody = (title: string, text: string, depth: number) => {
    let tiddlers: Record<string, Fields>;
    try {
      tiddlers = (JSON.parse(text) as { tiddlers: Record<string, Fields> }).tiddlers;
    } catch {
      return add("unchecked", title, "not a plugin");
    }
    if (!tiddlers || typeof tiddlers !== "object") return add("unchecked", title, "not a plugin");
    for (const [name, inner] of Object.entries(tiddlers).sort(([a], [b]) => a.localeCompare(b))) {
      try {
        tick();
        scanTiddler(name, inner ?? {}, depth);
      } catch (error) {
        if (!(error instanceof OutOfTime)) throw error;
        add("unchecked", name, "took too long");
      }
    }
  };

  if (isProtected(pack)) add("core", pack);
  scanBody(pack, typeof fields.text === "string" ? fields.text : "", 0);
  const first = (kind: ScanKind) => findings.find((finding) => finding.kind === kind);
  const stored = first("storage");
  if (stored && (first("network") ?? first("script"))) findings.push({ ...stored, kind: "leak" });
  return findings;
};
