/** Opens today's journal entry, for the sidebar's Journal and the palette's "New journal". */
import { collectNewJournalTagsFromConfig } from "../tiddly-trash/trash-core";
import { prepareUnwrittenNote, type UnwrittenNoteTw } from "../unwritten-note";

export type JournalEntryTw = UnwrittenNoteTw & {
  utils: { formatDateString(date: Date, template: string): string };
};

export function todaysJournalTitle({ wiki, utils }: JournalEntryTw): string {
  return utils.formatDateString(new Date(), wiki.getTiddlerText("$:/config/NewJournal/Title", "YYYY-0MM-0DD"));
}

export function openTodaysJournal(tw: JournalEntryTw, navigate: (title: string) => void): void {
  const title = todaysJournalTitle(tw);
  const tags = collectNewJournalTagsFromConfig(
    tw.wiki.getTiddlerText("$:/config/NewJournal/Tags", ""),
    tw.wiki.getTiddler("$:/config/NewJournal/Tags")?.fields.tags,
  );
  prepareUnwrittenNote(tw, {
    title,
    text: tw.wiki.getTiddlerText("$:/config/NewJournal/Text", ""),
    tags,
    type: "text/vnd.tiddlywiki",
  });
  navigate(title);
}
