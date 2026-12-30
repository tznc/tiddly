const IMPORTABLE_EXTENSIONS = [".tid", ".md", ".json", ".ics", ".apkg", ".canvas", ".pdf", ".org"];

/** A window event: the wiki asks the shell to pick Anki decks and import them. */
export const IMPORT_ANKI_EVENT = "tiddly:import-anki";

export function isImportableTiddlerPath(path: string): boolean {
  const lower = path.toLowerCase();
  return IMPORTABLE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

export function filterImportableTiddlerPaths(paths: string[]): string[] {
  return paths.filter(isImportableTiddlerPath);
}

/** Last path segment, for display only — accepts both `/` and `\` separators. */
export function basenameForDisplay(path: string): string {
  const segments = path.split(/[/\\]/);
  return segments[segments.length - 1] || path;
}

/** Imported titles that are plugin, theme or language packs: these wait for review. */
export function importedPluginTitles(titles: string[]): string[] {
  return titles.filter((title) => /^\$:\/((plugins|themes)\/[^/]+\/[^/]+|languages\/[^/]+)$/.test(title));
}
