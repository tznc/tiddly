import { readCanvasFile, twGetTiddler, twPutTiddler } from "./lib/api";
import { importJsonCanvas, importTitle } from "./wiki/plugins/tiddly-canvas/json-canvas-import";
import { basenameForDisplay } from "./wiki-import";

export const isCanvasPath = (path: string): boolean => path.toLowerCase().endsWith(".canvas");

const readFields = async (title: string): Promise<Record<string, string> | undefined> => {
  try {
    return (await twGetTiddler(title)) as Record<string, string>;
  } catch {
    return undefined;
  }
};

/**
 * Imports an Obsidian `.canvas` file as a tiddly-canvas named after the file. Notes it
 * links get canvas links in their text; their other fields are kept. Returns the titles
 * written, the canvas first, and the number of cards skipped.
 */
export const importCanvasFile = async (path: string): Promise<{ titles: string[]; skipped: number }> => {
  const source = await readCanvasFile(path);
  const getText = async (title: string) => (await readFields(title))?.text;
  const name = importTitle(basenameForDisplay(path).replace(/\.canvas$/i, "")) || "Untitled";
  let canvasTitle = name;
  for (let n = 2; (await readFields(canvasTitle)) !== undefined; n++) canvasTitle = `${name} (${n})`;

  const getType = async (title: string) => (await readFields(title))?.type;
  const result = await importJsonCanvas(source, canvasTitle, { getText, getType });
  const titles: string[] = [];
  for (const tiddler of [result.canvas, ...result.tiddlers]) {
    const existing = await readFields(tiddler.title);
    await twPutTiddler(tiddler.title, { ...existing, ...tiddler });
    titles.push(tiddler.title);
  }
  return { titles, skipped: result.skipped.nodes };
};
