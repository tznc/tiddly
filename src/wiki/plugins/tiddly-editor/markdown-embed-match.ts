// Which lines are Markdown embeds. Shared by the rich editor and the read view, so no UI imports here.

export type Syntax = "curly" | "wikilink";

// Not `{{c1::...}}`, a cloze deletion.
const CURLY = /^\{\{(?!c\d+::)([^{}|]+)\}\}$/;
const WIKILINK = /^!\[\[([^[\]|#^]+)\]\]$/;
// `![[Photo.png]]` names a vault file, not a tiddler title; only drawings keep their extension.
const FILE_EXTENSION = /\.[A-Za-z0-9]{1,5}$/;
const DRAWING_EXTENSION = ".excalidraw";

/** The tiddler an embed shows: Obsidian names drawings by file, `Flow.excalidraw` is tiddler `Flow`. */
export const embedTitle = (target: string): string =>
  target.endsWith(DRAWING_EXTENSION) ? target.slice(0, -DRAWING_EXTENSION.length) : target;

export const matchEmbed = (line: string): { title: string; syntax: Syntax } | null => {
  const curly = CURLY.exec(line);
  if (curly) return { title: curly[1].trim(), syntax: "curly" };
  const wikilink = WIKILINK.exec(line);
  if (!wikilink) return null;
  const target = wikilink[1].trim();
  if (FILE_EXTENSION.test(target) && !target.endsWith(DRAWING_EXTENSION)) return null;
  return { title: target, syntax: "wikilink" };
};
