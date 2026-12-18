/** What a plugin pack contains, grouped for the review dialog. */
export interface PackSummary {
  name: string;
  description: string | null;
  version: string | null;
  /** JS modules: these run code inside the wiki. */
  modules: string[];
  /** Tiddlers outside the pack's own namespace: they replace another plugin's or core tiddlers. */
  overrides: string[];
  /** Everything else: wikitext, styles, data. */
  content: string[];
  error: string | null;
}

const isModule = (fields: Record<string, unknown>) =>
  typeof fields["module-type"] === "string" || fields.type === "application/javascript";

export const summarizePack = (fields: Record<string, string>): PackSummary => {
  const title = fields.title ?? "";
  const summary: PackSummary = {
    name: fields.name || title,
    description: fields.description || null,
    version: fields.version || null,
    modules: [],
    overrides: [],
    content: [],
    error: null,
  };
  let tiddlers: unknown;
  try {
    tiddlers = (JSON.parse(fields.text ?? "") as { tiddlers?: unknown }).tiddlers;
  } catch {
    return { ...summary, error: "The plugin body is not valid JSON." };
  }
  if (!tiddlers || typeof tiddlers !== "object") {
    return { ...summary, error: "The plugin body has no tiddlers." };
  }
  for (const [inner, innerFields] of Object.entries(tiddlers as Record<string, Record<string, unknown>>).sort(
    ([a], [b]) => a.localeCompare(b),
  )) {
    if (isModule(innerFields ?? {})) summary.modules.push(inner);
    else if (!inner.startsWith(`${title}/`)) summary.overrides.push(inner);
    else summary.content.push(inner);
  }
  return summary;
};
