/**
 * Field patches behind the task-state toolbar actions. Pure: the widget in
 * index.ts reads the tiddler and config, calls these, and writes the patch.
 */
import {
  applyTodoState,
  cyclePriority,
  cycleTodo,
  effectiveTodo,
  isDoneKeyword,
  parseTodoSequence,
  PRIORITY_FIELD,
  TODO_FIELD,
  type FieldPatch,
  type Fields,
  type TodoSequence,
} from "./org-core";

export const TODO_KEYWORDS_CONFIG =
  "$:/config/tiddly-org/todo-keywords" as const;

const OUTLINE_PARENT_FIELD = "outline-parent";
const OUTLINE_DONE_FIELD = "outline-done";

const pad = (n: number) => String(n).padStart(2, "0");

/** Local wall-clock time as `YYYY-MM-DDTHH:MM`, the form org-core expects for "now". */
export const toFloating = (date: Date): string =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

export const readTodoSequence = (
  configText: string | undefined,
): TodoSequence => parseTodoSequence(configText ?? "");

/**
 * Patch for moving a tiddler to `target`, or to the next state in the cycle.
 * Outline items (tiddly-bullets) also get `outline-done`, so the bullets
 * checkbox and the task state never disagree.
 */
export const nextTodoPatch = (
  fields: Fields,
  seq: TodoSequence,
  nowFloating: string,
  target?: string,
): FieldPatch => {
  const next = target ?? cycleTodo(effectiveTodo(fields), seq);
  const patch = applyTodoState(fields, next, seq, nowFloating);
  if (OUTLINE_PARENT_FIELD in fields || OUTLINE_DONE_FIELD in fields) {
    patch[OUTLINE_DONE_FIELD] = isDoneKeyword(patch[TODO_FIELD] ?? "", seq)
      ? "yes"
      : undefined;
  }
  return patch;
};

export const nextPriorityPatch = (fields: Fields): FieldPatch => {
  const current =
    typeof fields[PRIORITY_FIELD] === "string"
      ? (fields[PRIORITY_FIELD] as string)
      : "";
  return { [PRIORITY_FIELD]: cyclePriority(current) || undefined };
};
