/** Pure helpers for a PDF's outline (bookmarks). */

type OutlineNode = { title: string; dest: unknown; items?: OutlineNode[] };
export type OutlineEntry = { title: string; depth: number; dest: unknown };

/** `doc.getOutline()` as a flat, indented list. */
export const flattenOutline = (
  nodes: OutlineNode[] | null,
  depth = 0,
): OutlineEntry[] =>
  (nodes ?? []).flatMap((node) => [
    { title: node.title.trim(), depth, dest: node.dest },
    ...flattenOutline(node.items ?? [], depth + 1),
  ]);

type DestDoc = {
  getDestination(name: string): Promise<unknown[] | null>;
  getPageIndex(ref: { num: number; gen: number }): Promise<number>;
};

/** A destination (a name, or an explicit array led by a page reference or index) as a 1-based page. */
export const destToPage = async (
  doc: DestDoc,
  dest: unknown,
): Promise<number | null> => {
  const explicit =
    typeof dest === "string" ? await doc.getDestination(dest) : dest;
  if (!Array.isArray(explicit) || explicit.length === 0) return null;
  const target = explicit[0];
  if (Number.isInteger(target)) return (target as number) + 1;
  if (target && typeof target === "object" && "num" in target) {
    return (await doc.getPageIndex(target as { num: number; gen: number })) + 1;
  }
  return null;
};
