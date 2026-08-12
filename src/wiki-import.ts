const IMPORTABLE_EXTENSIONS = [".tid", ".json"];

export function isImportableTiddlerPath(path: string): boolean {
  const lower = path.toLowerCase();
  return IMPORTABLE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

export function filterImportableTiddlerPaths(paths: string[]): string[] {
  return paths.filter(isImportableTiddlerPath);
}
