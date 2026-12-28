/** Reads agenda items out of a live wiki; shared by the Agenda page, Home tile and Reminders. */
import { type AgendaEntry, deadlineWarnings } from "./agenda-core";
import { orgEnabled } from "./enabled";
import type { Fields } from "./org-core";
import { readTodoSequence, TODO_KEYWORDS_CONFIG, toFloating } from "./todo-actions";

export type AgendaWiki = {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): { fields: Fields } | undefined;
  getTiddlerText(title: string): string | undefined;
};

export const AGENDA_ITEMS_FILTER = "[has[scheduled]] [has[deadline]] +[!is[system]!has[draft.of]]";

export const loadAgendaItems = (wiki: AgendaWiki) =>
  wiki.filterTiddlers(AGENDA_ITEMS_FILTER).flatMap((title) => {
    const tiddler = wiki.getTiddler(title);
    return tiddler ? [{ title, fields: tiddler.fields }] : [];
  });

export const loadTodoSequence = (wiki: AgendaWiki) => readTodoSequence(wiki.getTiddlerText(TODO_KEYWORDS_CONFIG));

/** Deadlines to surface next to reminders today (derived; nothing is stored). */
export const loadDeadlineWarnings = (wiki: AgendaWiki, now: Date): AgendaEntry[] =>
  orgEnabled(wiki) ? deadlineWarnings(loadAgendaItems(wiki), toFloating(now).slice(0, 10), loadTodoSequence(wiki)) : [];
