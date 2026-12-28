import { type ReactElement, useRef } from "react";

import { Button } from "../components/ui/button";
import { buildAgenda } from "./agenda-core";
import { loadAgendaItems, loadTodoSequence } from "./agenda-wiki";
import { EntryRow, useRowFocus, useToday, useWikiVersion } from "./agenda-ui";
import { headingItems, useOrgHeadings } from "./org-headings";
import { openAgenda } from "./org-views";

declare const $tw: { wiki: Parameters<typeof loadAgendaItems>[0] };

const ROWS = 10;

/** Home grid tile: today's agenda (due, overdue and warned items) with state chips. */
export function TodayTile({ navigate }: { navigate: (title: string) => void }): ReactElement {
  useWikiVersion();
  const root = useRef<HTMLDivElement>(null);
  useRowFocus(root);
  const { headings, error, cycle } = useOrgHeadings();
  const today = useToday();
  const [day] = buildAgenda([...loadAgendaItems($tw.wiki), ...headingItems(headings)], {
    start: today,
    days: 1,
    today,
    seq: loadTodoSequence($tw.wiki),
  });
  return (
    <div ref={root} data-tiddly-part="org-today">
      {error && (
        <p role="alert" className="tiddly-tile-text text-destructive">
          {error}
        </p>
      )}
      {day.entries.length === 0 ? (
        <p className="tiddly-tile-text">Nothing on today's agenda.</p>
      ) : (
        <ul className="tiddly-tile-list">
          {day.entries.slice(0, ROWS).map((entry) => (
            <EntryRow
              key={`${entry.kind}:${entry.title}:${entry.heading?.start}`}
              entry={entry}
              navigate={navigate}
              cycle={cycle}
              showNote={false}
              titleClassName="tiddly-tile-row -ml-1.5 basis-full @lg:ml-0 @lg:basis-0 @lg:grow"
            />
          ))}
        </ul>
      )}
      {day.entries.length > ROWS && (
        <Button variant="ghost" onClick={openAgenda}>
          and {day.entries.length - ROWS} more
        </Button>
      )}
    </div>
  );
}
