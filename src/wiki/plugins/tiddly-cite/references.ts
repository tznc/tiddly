/**
 * Reference tiddlers: one `@key` tiddler per cited source, holding its CSL-JSON, flat fields for
 * filters and lists, and cached formatted strings so published wikis (no Rust side) still show
 * citations. The user's own notes on a source live in its text and are never overwritten.
 */
import type { CiteItem, CiteRendered, CslItem } from "../../bridge";
import { findCitations } from "./citations";

import { REFERENCE_TAG } from "./config";

export { REFERENCE_TAG };

export const referenceTitle = (key: string): string => `@${key}`;

/** Each cited key once, in order of first appearance. */
export const citedKeys = (text: string): string[] => [
  ...new Set(
    findCitations(text).flatMap((citation) =>
      citation.items.map((item) => item.key),
    ),
  ),
];

type CslName = { family?: string; given?: string; literal?: string };

const authors = (item: CslItem): string =>
  ((item.author as CslName[] | undefined) ?? [])
    .map(
      (name) =>
        name.literal ?? [name.family, name.given].filter(Boolean).join(", "),
    )
    .join("; ");

const year = (item: CslItem): string => {
  const parts = (item.issued as { "date-parts"?: unknown[][] } | undefined)?.[
    "date-parts"
  ];
  return parts?.[0]?.[0] !== undefined ? String(parts[0][0]) : "";
};

/** Plain text of an HTML fragment, so the cached in-text citation can never carry markup. */
const plainText = (html: string): string =>
  new DOMParser().parseFromString(html, "text/html").body.textContent?.trim() ??
  "";

/**
 * The cite fields of a reference tiddler. `entry` stays HTML: it is shown through TiddlyWiki's own
 * parser (which drops unsafe elements), never assigned to innerHTML.
 */
export const referenceFields = (
  item: CslItem,
  intext: string,
  entry: string,
  style: string,
): Record<string, string> => {
  const fields: Record<string, string> = {
    title: referenceTitle(item.id),
    tags: REFERENCE_TAG,
    "cite-key": item.id,
    "cite-csl": JSON.stringify(item),
    "cite-authors": authors(item),
    "cite-year": year(item),
    "cite-title": typeof item.title === "string" ? item.title : "",
  };
  if (typeof item.DOI === "string") fields["cite-doi"] = item.DOI;
  if (typeof item.URL === "string") fields["cite-url"] = item.URL;
  fields["cite-intext"] = plainText(intext);
  fields["cite-entry"] = entry;
  fields["cite-style"] = style;
  if (typeof item.zoteroKey === "string") fields["zotero-key"] = item.zoteroKey;
  return fields;
};

export interface ReferenceWiki {
  getFields(title: string): Record<string, string> | undefined;
  putFields(fields: Record<string, string>): void;
}

export interface SyncDeps {
  wiki: ReferenceWiki;
  /** CSL items for the given keys, from every source of the wiki. */
  library: (keys: string[]) => Promise<CslItem[]>;
  render: (groups: CiteItem[][]) => Promise<CiteRendered>;
  style: string;
}

/** Creates or refreshes the reference tiddlers of `keys` that are in the library. */
export const syncReferences = async (
  keys: string[],
  { wiki, library, render, style }: SyncDeps,
): Promise<void> => {
  if (keys.length === 0) return;
  const byKey = new Map((await library(keys)).map((item) => [item.id, item]));
  const known = keys.filter((key) => byKey.has(key));
  if (known.length === 0) return;
  const rendered = await render(known.map((key) => [{ key }]));
  const entries = new Map(
    rendered.bibliography.map((entry) => [entry.key, entry.html]),
  );
  known.forEach((key, index) => {
    const next = referenceFields(
      byKey.get(key)!,
      rendered.citations[index] ?? "",
      entries.get(key) ?? "",
      style,
    );
    const existing = wiki.getFields(next.title);
    const tags = existing?.tags?.includes(REFERENCE_TAG)
      ? existing.tags
      : next.tags;
    const merged: Record<string, string> = { ...existing, ...next, tags };
    const changed =
      !existing ||
      Object.keys(merged).some((field) => merged[field] !== existing[field]);
    if (changed) wiki.putFields(merged);
  });
};

/**
 * The cached in-text citation for a group, for wikis shown without the Rust side. Only a plain
 * single-key group can use it; anything with a locator or several keys keeps its source text.
 */
export const cachedIntext = (
  items: CiteItem[],
  field: (title: string) => string | undefined,
): string | null => {
  if (items.length !== 1) return null;
  const [item] = items;
  if (item.prefix || item.suffix || item.suppressAuthor || item.authorInText)
    return null;
  return field(referenceTitle(item.key)) || null;
};

/**
 * The CSL items saved in the `@key` tiddlers of `keys`, so citations still format when a source
 * (Zotero, usually) is not available. `field` reads a tiddler's `cite-csl` field.
 */
export const savedReferences = (
  keys: string[],
  field: (title: string) => string | undefined,
): CslItem[] =>
  [...new Set(keys)].flatMap((key) => {
    try {
      const item = JSON.parse(field(referenceTitle(key)) ?? "") as CslItem;
      return item?.id === key ? [item] : [];
    } catch {
      return [];
    }
  });
