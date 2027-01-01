/**
 * Folds each first-party plugin's tiddlers into one TiddlyWiki JSON plugin pack titled
 * by `pluginTitle`. TiddlyWiki can only disable a plugin pack (via
 * `$:/config/Plugins/Disabled/<title>`), not loose module tiddlers.
 */

import { pluginTitle } from "../wiki/plugins/registry";

export type Fields = Record<string, string>;

export interface PackablePlugin {
  slug: string;
  name: string;
  description: string;
  formerSlug?: string;
}

export interface FoldResult {
  /** File names to delete from the generated tiddlers directory. */
  remove: string[];
  write: Array<{ fileName: string; content: string }>;
}

export const parseTid = (raw: string): Fields => {
  const sep = raw.indexOf("\n\n");
  const header = sep === -1 ? raw : raw.slice(0, sep);
  const fields: Fields = { text: sep === -1 ? "" : raw.slice(sep + 2) };
  for (const line of header.split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    fields[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return fields;
};

const serializeTid = (fields: Fields): string => {
  const { text = "", ...header } = fields;
  const lines = Object.entries(header).map(([key, value]) => `${key}: ${value}`);
  return `${lines.join("\n")}\n\n${text}\n`;
};

export const foldIntoPluginPacks = (files: Map<string, string>, plugins: PackablePlugin[]): FoldResult => {
  const result: FoldResult = { remove: [], write: [] };
  const parsed = [...files].map(([fileName, raw]) => ({ fileName, fields: parseTid(raw) }));

  for (const plugin of plugins) {
    const packTitle = pluginTitle(plugin.slug);
    const prefixes = [plugin.slug, plugin.formerSlug].flatMap((slug) => (slug ? [`${pluginTitle(slug)}/`] : []));
    let header: Fields = {
      title: packTitle,
      name: plugin.name,
      description: plugin.description,
      "plugin-type": "plugin",
      type: "application/json",
    };
    const inner: Record<string, Fields> = {};
    let found = false;

    for (const { fileName, fields } of parsed) {
      if (fields.title === packTitle && fields["plugin-type"]) {
        const { text, ...existingHeader } = fields;
        header = { ...header, ...existingHeader };
        const packed = (JSON.parse(text) as { tiddlers: Record<string, Fields> }).tiddlers;
        for (const [title, tiddler] of Object.entries(packed)) inner[title] ??= tiddler;
      } else if (prefixes.some((prefix) => fields.title?.startsWith(prefix))) {
        inner[fields.title] = fields; // loose tiddlers win over a pack's copy
      } else {
        continue;
      }
      found = true;
      result.remove.push(fileName);
    }

    if (found) {
      result.write.push({
        fileName: `${plugin.slug}.plugin.tid`,
        content: serializeTid({ ...header, text: JSON.stringify({ tiddlers: inner }) }),
      });
    }
  }
  return result;
};
