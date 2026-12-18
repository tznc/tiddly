/** Pure helpers for `<<bibliography>>`: which citations a reference list covers, and its offline form. */
import type { CiteItem } from "../../bridge";
import { findCitations } from "./citations";
import { referenceTitle } from "./references";

/** Every citation group of the texts, in order, so numbered styles match the citations. */
export const bibliographyGroups = (texts: string[]): CiteItem[][] =>
  texts.flatMap((text) =>
    findCitations(text).map((citation) => citation.items),
  );

/**
 * Cached bibliography entries (`cite-entry` of each `@key` tiddler), for wikis shown without the
 * Rust side. Sorted by author, then year, as author-date styles do.
 */
export const cachedEntries = (
  keys: string[],
  field: (title: string, name: string) => string | undefined,
): string[] =>
  [...new Set(keys)]
    .map((key) => referenceTitle(key))
    .filter((title) => field(title, "cite-entry"))
    .sort((a, b) => {
      const order = (title: string) =>
        `${field(title, "cite-authors") ?? ""}\u0000${field(title, "cite-year") ?? ""}`;
      return order(a).localeCompare(order(b));
    })
    .map((title) => field(title, "cite-entry")!);
