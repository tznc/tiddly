/**
 * Pure helpers for the Anki CSV export plugin: export-profile storage shape and
 * Anki-importable CSV generation. Kept free of `$tw` so it can be unit-tested in Node.
 */
import { parseTwList } from "../shared-tags";

export const ANKI_VIEW_TITLE = "$:/plugins/tiddly-anki/ui/AnkiView" as const;
export const ANKI_PROFILE_TAG = "$:/tags/tiddly-anki/ExportProfile" as const;
export const ANKI_PROFILE_PREFIX = "$:/plugins/tiddly-anki/exports/" as const;

export interface AnkiExportProfile {
  /** Tiddler title this profile is stored under. */
  title: string;
  /** Display name, and the default deck/file name basis. */
  name: string;
  /** TW filter selecting the source tiddlers ("export path"). */
  filter: string;
  deckName: string;
  noteType: string;
  /** Tiddler field used for the Anki "Front" column; "title" means the tiddler title itself. */
  frontField: string;
  /** Tiddler field used for the Anki "Back" column. */
  backField: string;
  /** Add a third CSV column with the tiddler's TW tags, converted to Anki tag syntax. */
  includeTags: boolean;
}

export const DEFAULT_PROFILE_DEFAULTS = {
  noteType: "Basic",
  frontField: "title",
  backField: "text",
  includeTags: false,
} as const;

/** Lower-kebab-case slug used as the tiddler title suffix; never empty. */
export function slugifyProfileName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "export";
}

/** Picks a tiddler title for a new profile, appending a numeric suffix on collision. */
export function profileTitleForName(name: string, existingTitles: Iterable<string>): string {
  const existing = new Set(existingTitles);
  const base = `${ANKI_PROFILE_PREFIX}${slugifyProfileName(name)}`;
  if (!existing.has(base)) return base;
  let n = 2;
  let candidate = `${base}-${n}`;
  while (existing.has(candidate)) {
    n += 1;
    candidate = `${base}-${n}`;
  }
  return candidate;
}

export function serializeProfile(profile: Omit<AnkiExportProfile, "title">): string {
  return JSON.stringify(
    {
      name: profile.name,
      filter: profile.filter,
      deckName: profile.deckName,
      noteType: profile.noteType,
      frontField: profile.frontField,
      backField: profile.backField,
      includeTags: profile.includeTags,
    },
    null,
    2,
  );
}

/** Returns null for tiddlers that aren't a valid (or are a malformed) export profile. */
export function parseProfileTiddler(title: string, text: string | undefined | null): AnkiExportProfile | null {
  if (!text?.trim()) return null;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  const name = typeof parsed.name === "string" ? parsed.name.trim() : "";
  const filter = typeof parsed.filter === "string" ? parsed.filter : "";
  if (!name || !filter) return null;
  return {
    title,
    name,
    filter,
    deckName: typeof parsed.deckName === "string" && parsed.deckName.trim() ? parsed.deckName : name,
    noteType: typeof parsed.noteType === "string" && parsed.noteType.trim() ? parsed.noteType : DEFAULT_PROFILE_DEFAULTS.noteType,
    frontField: typeof parsed.frontField === "string" && parsed.frontField.trim() ? parsed.frontField : DEFAULT_PROFILE_DEFAULTS.frontField,
    backField: typeof parsed.backField === "string" && parsed.backField.trim() ? parsed.backField : DEFAULT_PROFILE_DEFAULTS.backField,
    includeTags: parsed.includeTags === true,
  };
}

/** RFC 4180-ish quoting for a single CSV field (comma separator). */
export function csvEscapeField(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** Anki tags are whitespace-separated; collapse internal whitespace so a tag survives as one token. */
export function sanitizeAnkiTag(tag: string): string {
  return tag.trim().replace(/\s+/g, "_");
}

function fieldValueToText(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(String).join(" ");
  return String(value);
}

export interface AnkiSourceTiddler {
  title: string;
  fields: Record<string, unknown>;
}

/** Reads a tiddler's `tags` field into a plain string list, sanitized for Anki. */
export function tiddlerAnkiTags(fields: Record<string, unknown>): string[] {
  return parseTwList(fields.tags).map(sanitizeAnkiTag).filter(Boolean);
}

function fieldForColumn(source: AnkiSourceTiddler, fieldName: string): string {
  if (fieldName === "title") return source.title;
  return fieldValueToText(source.fields[fieldName]);
}

/**
 * Builds an Anki-importable CSV: `#`-prefixed directive lines (deck/note type/tags column) Anki's
 * importer reads before the data rows, then one Front/Back[/Tags] row per matched tiddler.
 * Rows with an empty Front are skipped — Anki rejects notes with a blank first field.
 */
export function buildAnkiCsv(profile: AnkiExportProfile, sources: AnkiSourceTiddler[]): string {
  const lines: string[] = ["#separator:Comma", "#html:false", `#notetype:${profile.noteType}`, `#deck:${profile.deckName}`];
  if (profile.includeTags) lines.push("#tags column:3");

  for (const source of sources) {
    const front = fieldForColumn(source, profile.frontField).trim();
    if (!front) continue;
    const back = fieldForColumn(source, profile.backField);
    const row = [csvEscapeField(front), csvEscapeField(back)];
    if (profile.includeTags) {
      row.push(csvEscapeField(tiddlerAnkiTags(source.fields).join(" ")));
    }
    lines.push(row.join(","));
  }

  return `${lines.join("\n")}\n`;
}

/** Suggested `.csv` file name for a profile's export, derived from its deck name. */
export function defaultExportFileName(profile: AnkiExportProfile): string {
  const base = (profile.deckName || profile.name).trim() || "export";
  return `${base}.csv`;
}
