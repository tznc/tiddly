export const HOME_TITLE = "Home" as const;
export const MAX_HOME_RECENTS = 10 as const;

export interface HomeCandidate {
  title: string;
  modified?: unknown;
  created?: unknown;
  draftOf?: unknown;
}

function asTimestamp(value: unknown): string {
  if (value == null) return "";
  return String(value).trim();
}

function byRecentDesc(a: HomeCandidate, b: HomeCandidate): number {
  const aModified = asTimestamp(a.modified);
  const bModified = asTimestamp(b.modified);
  if (aModified !== bModified) return bModified.localeCompare(aModified);

  const aCreated = asTimestamp(a.created);
  const bCreated = asTimestamp(b.created);
  if (aCreated !== bCreated) return bCreated.localeCompare(aCreated);

  return a.title.localeCompare(b.title);
}

function isExcludedHomeTitle(title: string, trashed: ReadonlySet<string>): boolean {
  if (title === HOME_TITLE) return true;
  if (title.startsWith("$:/")) return true;
  if (title === "$:/plugins/tiddly-trash/ui/TrashView") return true;
  if (title === "$:/TiddlyTrash") return true;
  return trashed.has(title);
}

export function computeHomeRiver(candidates: HomeCandidate[], trashed: ReadonlySet<string>): string[] {
  const recent = candidates
    .filter((candidate) => !candidate.draftOf)
    .filter((candidate) => !isExcludedHomeTitle(candidate.title, trashed))
    .sort(byRecentDesc)
    .slice(0, MAX_HOME_RECENTS)
    .map((candidate) => candidate.title);

  return [HOME_TITLE, ...recent];
}
