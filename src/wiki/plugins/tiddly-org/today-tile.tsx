import type { ReactElement } from "react";

import { buildAgenda } from "./agenda-core";
import { loadAgendaItems, loadTodoSequence } from "./agenda-wiki";
import { EntryRow, useWikiVersion } from "./agenda-ui";
import { toFloating } from "./todo-actions";

declare const $tw: { wiki: Parameters<typeof loadAgendaItems>[0] };

/** Home grid tile: today's agenda (due, overdue and warned items) with state chips. */
export function TodayTile({
  navigate,
}: {
  navigate: (title: string) => void;
}): ReactElement {
  useWikiVersion();
  const today = toFloating(new Date()).slice(0, 10);
  const [day] = buildAgenda(loadAgendaItems($tw.wiki), {
    start: today,
    days: 1,
    today,
    seq: loadTodoSequence($tw.wiki),
  });
  return (
    <div className="flex flex-col gap-2" data-tiddly-part="org-today">
      <h2 className="m-0 text-sm font-medium">Today</h2>
      {day.entries.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">
          Nothing on today's agenda.
        </p>
      ) : (
        <ul className="m-0 list-none divide-y divide-border p-0">
          {day.entries.map((entry) => (
            <EntryRow
              key={`${entry.kind}:${entry.title}`}
              entry={entry}
              navigate={navigate}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
