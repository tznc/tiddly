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

export const packTitle = (slug: string) => {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error("slug must be lower-case letters, digits and dashes");
  return `$:/plugins/user/${slug}`;
};

const bumpPatch = (version: string | undefined) => {
  const [major = 0, minor = 0, patch = 0] = (version ?? "").split(".").map((part) => Number.parseInt(part, 10) || 0);
  return version ? `${major}.${minor}.${patch + 1}` : "0.0.1";
};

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
  return {
    title,
    type: "application/json",
    "plugin-type": "plugin",
    "plugin-priority": existing?.["plugin-priority"] ?? "100",
    name: args.name ?? existing?.name ?? args.slug,
    description: args.description ?? existing?.description ?? "",
    version: bumpPatch(existing?.version),
    text: JSON.stringify({ tiddlers }, null, 1),
  };
};
