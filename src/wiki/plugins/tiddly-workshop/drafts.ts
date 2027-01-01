/** Workshop drafts: one tiddler each, so work in progress is saved with the wiki and is never run. */
import { packTitle } from "../../template-src/plugin-write";
import { readWorkshopPack, slugify, type WorkshopDraft } from "./pack";

type Fields = Record<string, string>;

/** What the workshop edits: a plugin and the sample notes its preview runs against. */
export interface Draft extends WorkshopDraft {
  notes: SampleNote[];
  /** Marks the installed pack this draft was made from or saved to. */
  installed?: string;
  /** Marks the pack that ran at the last update. The app puts it back when the user declines the update. */
  previous?: string;
  /** Attributes the preview gives the widget, as in a note. */
  attributes?: string;
}

export interface SampleNote {
  title: string;
  tags: string;
  text: string;
}

export interface DraftWiki {
  allTitles(): string[];
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
}

export const DRAFT_PREFIX = "$:/config/Tiddly/Workshop/";
const PACK_PREFIX = "$:/plugins/user/";

export const packTitleOf = (slug: string) => PACK_PREFIX + slug;

export const DEFAULT_NOTES: SampleNote[] = [
  { title: "Dune", tags: "Book", text: "Frank Herbert, 1965" },
  { title: "Emma", tags: "Book", text: "Jane Austen, 1815" },
  { title: "Buy milk", tags: "Task", text: "" },
];

export const STARTER_SOURCE = `import { useState } from "react";
import { Button, Input } from "tiddly";

export default function MyPlugin({ wiki }) {
  const [tag, setTag] = useState("Book");
  const titles = wiki.filter(\`[tag[\${tag}]sort[title]]\`);

  return (
    <div>
      <Input aria-label="Tag" value={tag} onChange={(event) => setTag(event.target.value)} />
      <ul>
        {titles.map((title) => (
          <li key={title}>
            <Button variant="ghost" onClick={() => wiki.open(title)}>{title}</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
`;

/**
 * Reads each object once. A draft or a pack with large files is slow to parse, and the page asks on
 * every keystroke. The wiki replaces the fields of a tiddler and never changes them, so they are the key.
 */
const once = <K extends object, V>(read: (key: K) => V) => {
  const known = new WeakMap<K, V>();
  return (key: K): V => {
    if (!known.has(key)) known.set(key, read(key));
    return known.get(key) as V;
  };
};

const isText = (value: unknown): value is string => typeof value === "string";
const list = <T>(value: unknown, keys: (keyof T)[]): T[] =>
  (Array.isArray(value) ? value : []).filter((item) => item && keys.every((key) => isText(item[key]))) as T[];

export const parseDraft = (slug: string, text: unknown): Draft | null => {
  try {
    const value = JSON.parse(String(text)) as Partial<Draft> | null;
    if (!value || !isText(value.source)) return null;
    return {
      slug,
      name: isText(value.name) ? value.name : slug,
      description: isText(value.description) ? value.description : "",
      source: value.source,
      sidebar: value.sidebar === true,
      assets: list(value.assets, ["name", "type", "text"]),
      notes: list(value.notes, ["title", "tags", "text"]),
      ...(isText(value.installed) && { installed: value.installed }),
      ...(isText(value.previous) && { previous: value.previous }),
      ...(isText(value.attributes) && { attributes: value.attributes }),
    };
  } catch {
    return null;
  }
};

export const draftFields = ({ slug, ...draft }: Draft): Fields => ({
  title: DRAFT_PREFIX + slug,
  type: "application/json",
  text: JSON.stringify(draft),
});

const asStrings = once(
  (fields: Record<string, unknown>): Fields =>
    Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, String(value)])),
);

export const packFields = (wiki: DraftWiki, slug: string): Fields | undefined => {
  const fields = wiki.getTiddler(packTitleOf(slug))?.fields;
  return fields && asStrings(fields);
};

const readPack = once(readWorkshopPack);

/** A short mark of the plugin in a pack: the same for the same code, files and settings. */
export const packMark = once((pack: Fields) => {
  const packed = readPack(pack);
  const text = packed ? pluginKey(packed) : "";
  let hash = 0;
  for (let at = 0; at < text.length; at++) hash = (Math.imul(hash, 31) + text.charCodeAt(at)) | 0;
  return `${text.length}-${hash >>> 0}`;
});

const readDraft = once((fields: Record<string, unknown>) =>
  parseDraft(String(fields.title).slice(DRAFT_PREFIX.length), fields.text),
);

/**
 * The name of an installed plugin that has no workshop source, such as an agent's or an import
 * that came under the same tag. A draft must not replace it or delete it.
 */
export const foreignName = (pack: Fields | undefined) => (pack && !readPack(pack) ? pack.name || pack.title : null);

/** The text of the saved draft, or undefined when there is none. */
export const savedDraft = (wiki: DraftWiki, slug: string) =>
  wiki.getTiddler(DRAFT_PREFIX + slug)?.fields.text as string | undefined;

/** Saved drafts that cannot be read, such as one that a sync cut off. The user can still copy their text. */
export const listDamaged = (wiki: DraftWiki): { slug: string; text: string }[] =>
  wiki.allTitles().flatMap((title) => {
    const slug = title.startsWith(DRAFT_PREFIX) ? title.slice(DRAFT_PREFIX.length) : "";
    const fields = slug && slugify(slug) === slug && wiki.getTiddler(title)?.fields;
    return fields && !readDraft(fields) ? [{ slug, text: String(fields.text ?? "") }] : [];
  });

/** Every plugin the workshop can open: saved drafts, and workshop packs that have none (an import). */
export const listDrafts = (wiki: DraftWiki): Draft[] => {
  const drafts = new Map<string, Draft>();
  // An edit to the plugin of a damaged draft would replace the text that can still be copied.
  const damaged = new Set(listDamaged(wiki).map(({ slug }) => slug));
  for (const title of wiki.allTitles()) {
    if (title.startsWith(DRAFT_PREFIX)) {
      const slug = title.slice(DRAFT_PREFIX.length);
      const fields = wiki.getTiddler(title)?.fields;
      const draft = slugify(slug) === slug && fields && readDraft(fields);
      if (draft) drafts.set(slug, draft);
    }
  }
  for (const title of wiki.allTitles()) {
    const name = title.slice(PACK_PREFIX.length);
    // A pack with a draft is not read: its files would be parsed for nothing.
    if (!title.startsWith(PACK_PREFIX) || name.includes("/")) continue;
    if (drafts.has(slugify(name)) || damaged.has(slugify(name))) continue;
    const pack = packFields(wiki, name);
    const draft = pack && readPack(pack);
    if (draft) drafts.set(draft.slug, { ...draft, notes: DEFAULT_NOTES, installed: packMark(pack) });
  }
  return [...drafts.values()].sort((a, b) => a.name.localeCompare(b.name));
};

/** A new plugin with a slug no plugin in the wiki uses, first-party or not. `tag` names it in the slug's place. */
export const newDraft = (wiki: DraftWiki, name: string, tag = ""): Draft => {
  const base = slugify(tag || name);
  packTitle(base); // throws for a reserved name
  const taken = (slug: string) => wiki.getTiddler(DRAFT_PREFIX + slug) || wiki.getTiddler(packTitleOf(slug));
  let slug = base;
  for (let n = 2; taken(slug); n++) slug = `${base}-${n}`;
  return {
    slug,
    name: name.trim(),
    description: "",
    source: STARTER_SOURCE,
    sidebar: true,
    assets: [],
    notes: DEFAULT_NOTES,
  };
};

export type DraftStatus = "draft" | "edited" | "review" | "off" | "on" | "kit";

/** Where a plugin stands. `running` is the text of the pack the wiki booted with, if any. */
export const draftStatus = (
  draft: Draft,
  pack: Fields | undefined,
  running: string | undefined,
  disabled: boolean,
): DraftStatus => {
  if (!pack) return "draft";
  const packed = readPack(pack);
  if (!packed || !samePlugin(packed, draft)) return "edited";
  if (disabled) return "off";
  return running === pack.text ? "on" : "review";
};

/**
 * The installed plugin when something other than this draft wrote it, such as an import or an
 * agent. The draft must not replace it before the user has chosen.
 */
export const otherVersion = (draft: Draft, pack: Fields | undefined): WorkshopDraft | null => {
  if (!pack || draft.installed === packMark(pack) || draft.previous === packMark(pack)) return null;
  const packed = readPack(pack);
  return packed && !samePlugin(packed, draft) ? packed : null;
};

const shownName = ({ name, slug }: WorkshopDraft) => name.trim() || slug;

/** The same plugin as by `pluginKey`, without writing all its files into a string. */
const samePlugin = (a: WorkshopDraft, b: WorkshopDraft) => {
  const files = new Map(b.assets.map((asset) => [asset.name, asset]));
  return (
    shownName(a) === shownName(b) &&
    a.description === b.description &&
    a.source === b.source &&
    a.sidebar === b.sidebar &&
    a.assets.length === b.assets.length &&
    a.assets.every(({ name, type, text }) => files.get(name)?.type === type && files.get(name)?.text === text)
  );
};

const pluginKey = (value: WorkshopDraft) =>
  JSON.stringify([shownName(value), value.description, value.source, value.sidebar, assetKey(value)]);

const assetKey = ({ assets }: WorkshopDraft) =>
  assets.map(({ name, type, text }) => [name, type, text]).sort(([a], [b]) => (a < b ? -1 : 1));
