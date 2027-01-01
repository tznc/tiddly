/** Builds the plugin pack an agent's `plugin_write` call asks for. */

type Fields = Record<string, string>;

export interface WriteArgs {
  /** The pack is `$:/plugins/user/<slug>`. */
  slug: string;
  name?: string | null;
  description?: string | null;
  /** Inner tiddlers to add or replace, by title. A title without `$:/` is relative to the pack. */
  tiddlers?: Record<string, Fields> | null;
  /** Inner tiddler titles to remove (relative titles allowed). */
  remove?: string[] | null;
  /** Start from an empty pack instead of patching the existing one. */
  replace?: boolean | null;
}

/** Names that start with this are for the built-in plugins. Rust refuses to save them too (`refuse_reserved`). */
export const RESERVED_SLUG = "tiddly-app-";
export const RESERVED_MESSAGE = `Names that start with "${RESERVED_SLUG}" are reserved for Tiddly's built-in plugins.`;
export const isReservedSlug = (slug: string) => slug.startsWith(RESERVED_SLUG);

export const packTitle = (slug: string) => {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error("slug must be lower-case letters, digits and dashes");
  if (isReservedSlug(slug)) throw new Error(RESERVED_MESSAGE);
  return `$:/plugins/user/${slug}`;
};

const bumpVersion = (version: string | undefined) => {
  if (!version) return "0.0.1";
  const [release, ...rest] = version.split("-");
  const [major = 0, minor = 0, patch = 0] = release.split(".").map((part) => Number.parseInt(part, 10) || 0);
  if (rest.length === 0) return `${major}.${minor}.${patch + 1}`;
  // A pre-release stays one until its author gives it another version.
  const label = rest.join("-");
  const number = /^(.*?)(\d+)$/.exec(label);
  return `${release}-${number ? number[1] + (Number(number[2]) + 1) : `${label}.1`}`;
};

/** Fields that belong to the saved file, not to the plugin. */
const FILE_FIELDS = new Set(["bag", "revision", "created", "creator", "modified", "modifier"]);

export const buildPack = (existing: Fields | undefined, args: WriteArgs): Fields => {
  const title = packTitle(args.slug);
  const resolve = (inner: string) => (inner.startsWith("$:/") ? inner : `${title}/${inner.replace(/^\/+/, "")}`);
  let tiddlers: Record<string, Fields> = {};
  if (existing && !args.replace) {
    try {
      tiddlers = (JSON.parse(existing.text ?? "") as { tiddlers?: Record<string, Fields> }).tiddlers ?? {};
    } catch {
      tiddlers = {};
    }
  }
  for (const inner of args.remove ?? []) delete tiddlers[resolve(inner)];
  for (const [inner, fields] of Object.entries(args.tiddlers ?? {})) {
    const resolved = resolve(inner);
    tiddlers[resolved] = { title: resolved, ...fields };
    tiddlers[resolved].title = resolved;
  }
  const kept = Object.entries(existing ?? {}).filter(([name]) => !FILE_FIELDS.has(name));
  return {
    ...Object.fromEntries(kept),
    title,
    type: "application/json",
    "plugin-type": "plugin",
    "plugin-priority": existing?.["plugin-priority"] ?? "100",
    name: args.name ?? existing?.name ?? args.slug,
    description: args.description ?? existing?.description ?? "",
    version: bumpVersion(existing?.version),
    text: JSON.stringify({ tiddlers }, null, 1),
  };
};
