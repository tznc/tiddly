/** Whether opening a note leaves journal mode. */
export function shouldStayInJournalMode(
  navigateTo: string,
  journalTitleSet: ReadonlySet<string>,
  getTiddler: (t: string) => { fields: Record<string, unknown> } | undefined,
): boolean {
  if (!navigateTo) return false;
  if (journalTitleSet.has(navigateTo)) return true;
  const t = getTiddler(navigateTo);
  const draftOf = t?.fields?.["draft.of"];
  if (draftOf != null && journalTitleSet.has(String(draftOf))) return true;
  return false;
}
