// Reads a wiki folder on disk, so specs can check what the app wrote.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface TidFile {
  path: string;
  fields: Record<string, string>;
  text: string;
}

/** Parses a `.tid` file: header lines, a blank line, then the body. */
export function parseTid(path: string): TidFile {
  const raw = readFileSync(path, "utf8");
  const split = raw.indexOf("\n\n");
  const header = split === -1 ? raw : raw.slice(0, split);
  const text = split === -1 ? "" : raw.slice(split + 2);
  const fields: Record<string, string> = {};
  for (const line of header.split("\n")) {
    const colon = line.indexOf(":");
    if (colon > 0) fields[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return { path, fields, text };
}

/** Every `.tid` file under `<wiki>/tiddlers`, by its `title` field. */
export function tidFiles(wiki: string): Map<string, TidFile> {
  const files = new Map<string, TidFile>();
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".tid")) {
        try {
          const tid = parseTid(path);
          files.set(tid.fields.title ?? entry.name, tid);
        } catch (error) {
          // The app can rename or trash a note after the folder was listed.
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
    }
  };
  walk(join(wiki, "tiddlers"));
  return files;
}
