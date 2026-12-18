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
