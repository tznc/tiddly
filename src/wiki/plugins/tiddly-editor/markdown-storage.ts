// `tiddly-save-transform` module: the sync adaptor runs it on each tiddler it saves. While
// Markdown storage is on, wikitext that converts cleanly is sent to disk as Markdown, which the
// backend writes as a `.md` file. The tiddler in the open wiki keeps its text until it reloads.
import { markdownStorageFields } from "./wikitext/toMarkdown";

export const SETTING_TITLE = "$:/config/tiddly/MarkdownStorage";

interface Wiki {
  getTiddlerText(title: string): string | null | undefined;
  renderText(outputType: string, textType: string, text: string): string;
}

export const transform = (title: string, fields: Record<string, string>, wiki: Wiki): Record<string, string> | null =>
  wiki.getTiddlerText(SETTING_TITLE)?.trim() === "yes"
    ? markdownStorageFields(title, fields, (text, type) => wiki.renderText("text/html", type, text))
    : null;

interface StoredTiddler {
  fields: Record<string, unknown>;
}

interface EditableWiki extends Wiki {
  each(callback: (tiddler: StoredTiddler, title: string) => void): void;
  getTiddler(title: string): StoredTiddler | undefined;
  addTiddler(fields: Record<string, unknown>): void;
}

const isWikitextNote = (title: string, fields: Record<string, unknown>) =>
  !title.startsWith("$:/") &&
  !fields["plugin-type"] &&
  fields["draft.of"] === undefined &&
  (!fields.type || fields.type === "text/vnd.tiddlywiki");

/**
 * Converts every existing wikitext note that Markdown shows exactly as it looks now, in place,
 * so the syncer saves each one as a `.md` file. Settings offers this only while Markdown storage
 * is on, which the open wiki may not have synced yet, so the setting is not checked here.
 * Returns the converted titles and the wikitext notes kept as they are.
 */
export const convertExisting = (wiki: EditableWiki): { converted: string[]; kept: string[] } => {
  const converted: string[] = [];
  const kept: string[] = [];
  const notes: string[] = [];
  wiki.each((tiddler, title) => {
    if (isWikitextNote(title, tiddler.fields)) notes.push(title);
  });
  for (const title of notes) {
    const tiddler = wiki.getTiddler(title)!;
    const text = String(tiddler.fields.text ?? "");
    const type = tiddler.fields.type ? String(tiddler.fields.type) : "";
    try {
      const result = markdownStorageFields(title, { title, text, type }, (source, sourceType) =>
        wiki.renderText("text/html", sourceType, source),
      );
      if (result === null) {
        kept.push(title);
        continue;
      }
      wiki.addTiddler({ ...tiddler.fields, text: result.text, type: result.type });
      converted.push(title);
    } catch (error) {
      console.warn(`Markdown storage: "${title}" is kept as it is`, error);
      kept.push(title);
    }
  }
  return { converted, kept };
};
