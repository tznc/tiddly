/**
 * What the plugin scanner can report. `text` finishes the sentence "This plugin can ...".
 * A `serious` finding is unusual enough in a normal plugin that the person must confirm it.
 */
export const SCAN_KINDS = {
  unchecked: { serious: true, text: "Contain parts that could not be checked" },
  code: { serious: true, text: "Run code made from text, which cannot be checked first" },
  hidden: { serious: true, text: "Hide what its code does" },
  app: { serious: true, text: "Reach Tiddly's own controls, such as files, commands and saved keys" },
  saving: { serious: true, text: "Take over how your notes are saved" },
  core: { serious: true, text: "Replace protected parts of Tiddly" },
  script: { serious: true, text: "Load more code, which this check cannot see" },
  form: { serious: true, text: "Send what you type to another site" },
  leak: { serious: true, text: "Read saved sign-ins and connect to the internet" },
  text: { serious: false, text: "Run code that it keeps as text" },
  network: { serious: false, text: "Connect to the internet" },
  frame: { serious: false, text: "Show pages from other sites" },
  storage: { serious: false, text: "Read cookies and data that this browser keeps" },
  delete: { serious: false, text: "Delete notes" },
  write: { serious: false, text: "Change your notes" },
  override: { serious: false, text: "Change built-in buttons, menus or text" },
  startup: { serious: false, text: "Start by itself when the wiki opens" },
} as const satisfies Record<string, { serious: boolean; text: string }>;

export type ScanKind = keyof typeof SCAN_KINDS;

export interface ScanFinding {
  kind: ScanKind;
  tiddler: string;
  line: number;
  /** The start of the code at that place. */
  excerpt: string;
  /** The site, name or reason behind the finding, when the code states it. */
  detail?: string;
}

/** What to tell the person first: warning signs, parts that could not be checked, abilities, or nothing. */
export type ScanResult = "warning" | "unchecked" | "abilities" | "none";

export const scanResult = (findings: ScanFinding[]): ScanResult => {
  if (findings.some(({ kind }) => SCAN_KINDS[kind].serious && kind !== "unchecked")) return "warning";
  if (findings.some(({ kind }) => kind === "unchecked")) return "unchecked";
  return findings.length > 0 ? "abilities" : "none";
};

/** What each part of the scanner needs from the scan that runs it. Offsets are into the text it was given. */
export interface ScanContext {
  report: (kind: ScanKind, offset: number, detail?: string) => void;
  /** Throws when the scan has used up its time. */
  tick: () => void;
  /** True for the plugin's own tiddlers and for TiddlyWiki's settings and temporary state. */
  isOwn: (title: string) => boolean;
  /** Scans code or markup found inside a string. */
  nested: (type: "javascript" | "html", text: string, offset: number) => void;
}

/** TiddlyWiki messages, hooks and modules that reach the internet or change notes. */
export const MESSAGES = new Map<string, ScanKind>([
  ["tm-http-request", "network"],
  ["tm-load-plugin-library", "network"],
  ["tm-open-external-window", "network"],
  ["$:/core/modules/utils/dom/http.js", "network"],
  ["tm-delete-tiddler", "delete"],
  ["th-deleting-tiddler", "delete"],
  ["th-saving-tiddler", "write"],
  ["tm-rename-tiddler", "write"],
  ["tm-perform-import", "write"],
]);

/** Stands in text for a part that is worked out as the code runs. */
export const UNKNOWN_PART = "\ufffd";

/** An address in CSS that the browser loads by itself. */
export const STYLE_ADDRESS = /(?:url\(\s*["']?|@import\s*["'])([^"')\s]{1,300})/gi;

const URL_START = /^\s*(?:https?:|wss?:)?(?:\/\/|\\\\)(?:[^/\\?#\s"'`<>]*@)?([^/\\?#\s"'`<>{}$:|]+)/i;

/** The site a URL points to, or null for a relative, unfinished or non-web address. */
export const hostOf = (url: string): string | null => {
  const host = URL_START.exec(url.slice(0, 300))?.[1].toLowerCase() ?? null;
  // Names of XML formats look like addresses, but nothing is loaded from them.
  return host === "www.w3.org" ? null : host;
};
