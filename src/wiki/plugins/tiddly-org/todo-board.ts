/** Pure TODO board model: one column per keyword in the sequence, cards by priority. */
import {
  effectiveTodo,
  type Fields,
  PRIORITY_FIELD,
  type TodoSequence,
} from "./org-core";

export type TodoCard = { title: string; todo: string; priority: string };
export type TodoColumn = { keyword: string; done: boolean; cards: TodoCard[] };

/** Tiddlers that carry a task state. */
export const TODO_ITEMS_FILTER = "[has[todo]!is[system]!has[draft.of]]";

const priorityRank = (card: TodoCard) =>
  card.priority ? card.priority.charCodeAt(0) : 0x7f;

export const buildTodoBoard = (
  items: { title: string; fields: Fields }[],
  seq: TodoSequence,
): TodoColumn[] => {
  const columns: TodoColumn[] = [
    ...seq.active.map((keyword) => ({ keyword, done: false, cards: [] })),
    ...seq.done.map((keyword) => ({ keyword, done: true, cards: [] })),
  ];
  for (const { title, fields } of items) {
    const todo = effectiveTodo(fields);
    if (!todo) continue;
    let column = columns.find((c) => c.keyword === todo);
    if (!column) {
      column = { keyword: todo, done: false, cards: [] };
      columns.push(column);
    }
    const priority = fields[PRIORITY_FIELD];
    column.cards.push({
      title,
      todo,
      priority: typeof priority === "string" ? priority.trim() : "",
    });
  }
  for (const column of columns)
    column.cards.sort(
      (a, b) =>
        priorityRank(a) - priorityRank(b) || a.title.localeCompare(b.title),
    );
  return columns;
};
