import { twPutTiddler } from "./lib/api";
import type { ImportTiddlerFilesResult, TwFields } from "./lib/types";

const parseTid = (contents: string): TwFields => {
  const [head, ...body] = contents.replace(/\r\n/g, "\n").split("\n\n");
  const fields = head.split("\n").flatMap((line) => {
    const colon = line.indexOf(":");
    return colon > 0 ? [[line.slice(0, colon).trim(), line.slice(colon + 1).trim()]] : [];
  });
  return { ...Object.fromEntries(fields), text: body.join("\n\n") };
};

/** One tiddler or an array of them. A tiddler field is always text, so other values are left out. */
const parseJson = (contents: string): TwFields[] =>
  [JSON.parse(contents)]
    .flat()
    .map((tiddler) =>
      Object.fromEntries(Object.entries<string>(tiddler ?? {}).filter(([, value]) => typeof value === "string")),
    );

/** The tiddlers in a `.tid` file or a TiddlyWiki `.json` export the user picked or dropped. */
export const readTiddlers = async (file: File): Promise<TwFields[]> => {
  const contents = await file.text();
  let tiddlers: TwFields[] = [];
  try {
    tiddlers = file.name.toLowerCase().endsWith(".tid") ? [parseTid(contents)] : parseJson(contents);
  } catch {
    // Reported below: a file that is not JSON holds no tiddlers.
  }
  if (tiddlers.length === 0 || tiddlers.some((fields) => !fields.title)) {
    throw new Error(`${file.name} is not a TiddlyWiki file.`);
  }
  return tiddlers;
};

/** Saves the tiddlers of picked or dropped files in the open wiki. */
export const importFiles = async (files: File[]): Promise<ImportTiddlerFilesResult> => {
  const result: ImportTiddlerFilesResult = { imported: [], errors: [] };
  for (const file of files) {
    try {
      for (const fields of await readTiddlers(file)) {
        await twPutTiddler(fields.title, fields);
        result.imported.push(fields.title);
      }
    } catch (error) {
      result.errors.push({ path: file.name, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
};
