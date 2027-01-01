/**
 * Reference tiddlers: one `@key` tiddler per cited source, holding its CSL-JSON, flat fields for
 * filters and lists, and cached formatted strings so published wikis (no Rust side) still show
 * citations. The user's own notes on a source live in its text and are never overwritten.
 */
import type { CiteItem, CiteRendered, CslItem } from "../../bridge";
import { parseStore, TRASH_STORE_TITLE } from "../tiddly-trash/trash-core";
import { findCitations, stripCode } from "./citations";

import { REFERENCE_TAG } from "./config";

export { REFERENCE_TAG };

export const referenceTitle = (key: string): string => `@${key}`;

/** Each cited key once, in order of first appearance. */
export const citedKeys = (text: string): string[] => [
  ...new Set(findCitations(stripCode(text)).flatMap((citation) => citation.items.map((item) => item.key))),
];

type CslName = { family?: string; given?: string; literal?: string };

const authors = (item: CslItem): string =>
  ((item.author as CslName[] | undefined) ?? [])
    .map((name) => name.literal ?? [name.family, name.given].filter(Boolean).join(", "))
    .join("; ");

const year = (item: CslItem): string => {
  const parts = (item.issued as { "date-parts"?: unknown[][] } | undefined)?.["date-parts"];
  return parts?.[0]?.[0] !== undefined ? String(parts[0][0]) : "";
};

/** Plain text of an HTML fragment, so the cached in-text citation can never carry markup. */
const plainText = (html: string): string =>
  new DOMParser().parseFromString(html, "text/html").body.textContent?.trim() ?? "";

/** Fields for the reader's eyes only. A reference tiddler is published with the wiki, so it never holds them. */
const PRIVATE_FIELDS = new Set(["note", "annote", "abstract", "keyword"]);

const shareable = (item: CslItem) =>
  Object.fromEntries(Object.entries(item).filter(([key]) => !PRIVATE_FIELDS.has(key)));

/**
 * The cite fields of a reference tiddler. `entry` stays HTML: show it only through `safeCiteHtml`,
 * never through TiddlyWiki's parser (library text is not wikitext) or innerHTML.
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
    "cite-csl": JSON.stringify(shareable(item)),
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

/** Removes the private fields from the `cite-csl` of reference tiddlers, with or without a source. */
export const stripPrivateFields = (titles: string[], wiki: ReferenceWiki): void => {
  for (const title of titles) {
    const existing = wiki.getFields(title);
    if (!existing?.tags?.includes(REFERENCE_TAG)) continue;
    let item: CslItem;
    try {
      item = JSON.parse(existing["cite-csl"] ?? "") as CslItem;
      if (!Object.keys(item).some((key) => PRIVATE_FIELDS.has(key))) continue;
    } catch {
      continue;
    }
    wiki.putFields({
      ...existing,
      "cite-csl": JSON.stringify(shareable(item)),
    });
  }
};

/** Titles held in the trash, tree cards included. */
const trashedTitles = (wiki: ReferenceWiki): Set<string> =>
  new Set(
    Object.values(parseStore(wiki.getFields(TRASH_STORE_TITLE)?.text).items).flatMap(({ fields, cards = [] }) =>
      [fields, ...cards].map((note) => note.title ?? ""),
    ),
  );

/** Creates or refreshes the reference tiddlers of `keys` that are in the library. */
export const syncReferences = async (keys: string[], { wiki, library, render, style }: SyncDeps): Promise<void> => {
  if (keys.length === 0) return;
  const byKey = new Map((await library(keys)).map((item) => [item.id, item]));
  const known = keys.filter((key) => byKey.has(key));
  if (known.length === 0) return;
  const rendered = await render(known.map((key) => [{ key }]));
  const entries = new Map(rendered.bibliography.map((entry) => [entry.key, entry.html]));
  const trashed = trashedTitles(wiki);
  known.forEach((key, index) => {
    const next = referenceFields(byKey.get(key)!, rendered.citations[index] ?? "", entries.get(key) ?? "", style);
    const existing = wiki.getFields(next.title);
    // A new empty note would take the place of the trashed one, and of the user's text on restore.
    if (!existing && trashed.has(next.title)) return;
    // The note can be the user's own, so its tags stay.
    const tags = existing?.tags?.includes(REFERENCE_TAG)
      ? existing.tags
      : [existing?.tags, next.tags].filter(Boolean).join(" ");
    const merged: Record<string, string> = { ...existing, ...next, tags };
    const changed = !existing || Object.keys(merged).some((field) => merged[field] !== existing[field]);
    if (changed) wiki.putFields(merged);
  });
};

/**
 * The cached in-text citation for a group, for wikis shown without the Rust side. Only a plain
 * single-key group can use it; anything with a locator or several keys keeps its source text.
 */
export const cachedIntext = (items: CiteItem[], field: (title: string) => string | undefined): string | null => {
  if (items.length !== 1) return null;
  const [item] = items;
  if (item.prefix || item.suffix || item.suppressAuthor || item.authorInText) return null;
  return field(referenceTitle(item.key)) || null;
};

/**
 * The CSL items saved in the `@key` tiddlers of `keys`, so citations still format when a source
 * (Zotero, usually) is not available. `field` reads a tiddler's `cite-csl` field.
 */
export const savedReferences = (keys: string[], field: (title: string) => string | undefined): CslItem[] =>
  [...new Set(keys)].flatMap((key) => {
    try {
      const item = JSON.parse(field(referenceTitle(key)) ?? "") as CslItem;
      return item?.id === key ? [item] : [];
    } catch {
      return [];
    }
  });
