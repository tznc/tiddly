import { parseTwList } from "../shared-tags";

const LABELS: Record<string, string> = {
  pdf: "PDF",
  docx: "Word (DOCX)",
  html: "HTML",
  latex: "LaTeX",
  markdown: "Markdown",
  typst: "Typst",
  odt: "OpenDocument (ODT)",
  epub: "EPUB",
  tid: "TID (.tid)",
  json: "JSON",
  csv: "CSV",
};

export const targetLabel = (id: string): string => LABELS[id] ?? id;

/** The `doc-targets` field (a TW list of target ids) when set, else PDF. */
export const defaultTargets = (fields: Record<string, unknown>, available: string[]): string[] => {
  const chosen = parseTwList(fields["doc-targets"]).filter((id) => available.includes(id));
  if (chosen.length > 0) return chosen;
  return available.includes("pdf") ? ["pdf"] : [];
};

/** `<wiki>/exports`: the destination that also works on mobile, which has no folder picker. */
export const exportsFolder = (wikiRootPath: string): string => {
  const separator = wikiRootPath.includes("\\") && !wikiRootPath.includes("/") ? "\\" : "/";
  return `${wikiRootPath.replace(/[\\/]+$/, "")}${separator}exports`;
};

export const toggleTarget = (selected: string[], id: string, available: string[]): string[] => {
  const next = selected.includes(id) ? selected.filter((t) => t !== id) : [...selected, id];
  return available.filter((t) => next.includes(t));
};

/**
 * A file name that no other note of this export has. It compares names as the app writes them
 * (`safe_file_stem` in docs.rs), and without case, as macOS and Windows do.
 */
export const freeStem = (taken: Set<string>, name: string): string => {
  const safe = name
    .replace(/[/\\:*?"<>|\p{Cc}]/gu, "_")
    .trim()
    .replace(/^\.+/, "")
    .trim();
  const stem = safe || "document";
  let free = stem;
  for (let n = 2; taken.has(free.toLowerCase()); n += 1) free = `${stem} ${n}`;
  taken.add(free.toLowerCase());
  return free;
};

/** It counts files, not errors: a note that failed as a whole has one error for all its files. */
export const runSummary = (results: { error: string | null }[], files: number): string => {
  const saved = results.filter((r) => !r.error).length;
  const text = `${saved} ${saved === 1 ? "file" : "files"} saved`;
  return saved < files ? `${text}, ${files - saved} not saved` : text;
};

export const failuresFirst = <T extends { error: string | null }>(results: T[]): T[] => [
  ...results.filter((r) => r.error),
  ...results.filter((r) => !r.error),
];
