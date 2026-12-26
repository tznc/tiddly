/** Workshop drafts: one tiddler each, so work in progress is saved with the wiki and is never run. */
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

export const packFields = (wiki: DraftWiki, slug: string): Fields | undefined => {
  const fields = wiki.getTiddler(packTitleOf(slug))?.fields;
  return fields && Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, String(value)]));
};

/** A short mark of the plugin in a pack: the same for the same code, files and settings. */
export const packMark = (pack: Fields) => {
  const packed = readWorkshopPack(pack);
  const text = packed ? pluginKey(packed) : "";
  let hash = 0;
  for (let at = 0; at < text.length; at++) hash = (Math.imul(hash, 31) + text.charCodeAt(at)) | 0;
  return `${text.length}-${hash >>> 0}`;
};

/**
 * The name of an installed plugin that has no workshop source, such as an agent's or an import
 * that came under the same tag. A draft must not replace it or delete it.
 */
export const foreignName = (pack: Fields | undefined) =>
  pack && !readWorkshopPack(pack) ? pack.name || pack.title : null;

/** The text of the saved draft, or undefined when there is none. */
export const savedDraft = (wiki: DraftWiki, slug: string) =>
  wiki.getTiddler(DRAFT_PREFIX + slug)?.fields.text as string | undefined;

/** Every plugin the workshop can open: saved drafts, and workshop packs that have none (an import). */
export const listDrafts = (wiki: DraftWiki): Draft[] => {
  const drafts = new Map<string, Draft>();
  for (const title of wiki.allTitles()) {
    if (title.startsWith(DRAFT_PREFIX)) {
      const slug = title.slice(DRAFT_PREFIX.length);
      const draft = slugify(slug) === slug && parseDraft(slug, wiki.getTiddler(title)?.fields.text);
      if (draft) drafts.set(slug, draft);
    }
  }
  for (const title of wiki.allTitles()) {
    const name = title.slice(PACK_PREFIX.length);
    if (!title.startsWith(PACK_PREFIX) || name.includes("/")) continue;
    const pack = packFields(wiki, name);
    const draft = pack && readWorkshopPack(pack);
    if (draft && !drafts.has(draft.slug))
      drafts.set(draft.slug, { ...draft, notes: DEFAULT_NOTES, installed: packMark(pack) });
  }
  return [...drafts.values()].sort((a, b) => a.name.localeCompare(b.name));
};

/** A new plugin with a slug no plugin in the wiki uses, first-party or not. `tag` names it in the slug's place. */
export const newDraft = (wiki: DraftWiki, name: string, tag = ""): Draft => {
  const base = slugify(tag || name);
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

export type DraftStatus = "draft" | "edited" | "review" | "off" | "on";

/** Where a plugin stands. `running` is the text of the pack the wiki booted with, if any. */
export const draftStatus = (
  draft: Draft,
  pack: Fields | undefined,
  running: string | undefined,
  disabled: boolean,
): DraftStatus => {
  if (!pack) return "draft";
  const packed = readWorkshopPack(pack);
  if (!packed || pluginKey(packed) !== pluginKey(draft)) return "edited";
  if (disabled) return "off";
  return running === pack.text ? "on" : "review";
};

/**
 * The installed plugin when something other than this draft wrote it, such as an import or an
 * agent. The draft must not replace it before the user has chosen.
 */
export const otherVersion = (draft: Draft, pack: Fields | undefined): WorkshopDraft | null => {
  if (!pack || draft.installed === packMark(pack) || draft.previous === packMark(pack)) return null;
  const packed = readWorkshopPack(pack);
  return packed && pluginKey(packed) !== pluginKey(draft) ? packed : null;
};

const pluginKey = (value: WorkshopDraft) =>
  JSON.stringify([value.name.trim() || value.slug, value.description, value.source, value.sidebar, assetKey(value)]);

const assetKey = ({ assets }: WorkshopDraft) =>
  assets.map(({ name, type, text }) => [name, type, text]).sort(([a], [b]) => (a < b ? -1 : 1));
