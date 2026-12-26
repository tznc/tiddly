/** Pure TODO board model: one column per keyword in the sequence, cards by priority. */
import type { OrgItem } from "../../../lib/types";
import { effectiveTodo, type Fields, PRIORITY_FIELD, type TodoSequence } from "./org-core";

/** `heading` is set for a heading of an `.org` note; `title` is then the note. */
export type TodoCard = {
  title: string;
  todo: string;
  priority: string;
  heading?: OrgItem;
};
export type TodoColumn = { keyword: string; done: boolean; cards: TodoCard[] };

/** Tiddlers that carry a task state. */
export const TODO_ITEMS_FILTER = "[has[todo]!is[system]!has[draft.of]]";

const priorityRank = (card: TodoCard) => (card.priority ? card.priority.charCodeAt(0) : 0x7f);

/** What the card reads: the heading's own title, or the note's. */
export const cardName = ({ title, heading }: TodoCard): string => heading?.path[heading.path.length - 1] ?? title;

export const buildTodoBoard = (
  items: { title: string; fields: Fields }[],
  seq: TodoSequence,
  headings: OrgItem[] = [],
): TodoColumn[] => {
  const columns: TodoColumn[] = [
    ...seq.active.map((keyword) => ({ keyword, done: false, cards: [] })),
    ...seq.done.map((keyword) => ({ keyword, done: true, cards: [] })),
  ];
  const cards: TodoCard[] = [
    ...items.map(({ title, fields }) => {
      const priority = fields[PRIORITY_FIELD];
      return {
        title,
        todo: effectiveTodo(fields),
        priority: typeof priority === "string" ? priority.trim() : "",
      };
    }),
    ...headings.map((heading) => ({
      title: heading.file,
      todo: heading.todo ?? "",
      priority: heading.priority ?? "",
      heading,
    })),
  ];
  for (const card of cards) {
    if (!card.todo) continue;
    let column = columns.find((c) => c.keyword === card.todo);
    if (!column) {
      column = {
        keyword: card.todo,
        done: false,
        cards: [],
      };
      columns.push(column);
    }
    column.cards.push(card);
  }
  for (const column of columns)
    column.cards.sort((a, b) => priorityRank(a) - priorityRank(b) || cardName(a).localeCompare(cardName(b)));
  return columns;
};
