import type { ReactElement } from "react";

import { Button } from "../components/ui/button";
import {
  type CalendarEvent,
  dayKeyForEvent,
  formatClock,
  formatDayKeyLocal,
  formatEventTimeRange,
} from "./calendar-core";

function dateLabel(dayKey: string): string {
  const date = new Date(`${dayKey}T00:00:00`);
  return date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

/** The day of the event's last moment: an all-day end, or a timed end at 00:00, belongs to the day before. */
function lastDayKey(event: CalendarEvent): string {
  const end = new Date(event.allDay ? `${dayKeyForEvent(event.end)}T00:00:00` : event.end);
  return Number.isNaN(end.getTime()) ? "" : formatDayKeyLocal(new Date(end.getTime() - 1));
}

function whenLabels(event: CalendarEvent): string[] {
  const first = dayKeyForEvent(event.start);
  const last = lastDayKey(event);
  if (last <= first) return [dateLabel(first), formatEventTimeRange(event)];
  if (event.allDay) return [`${dateLabel(first)} – ${dateLabel(last)}`, "All day"];
  return [
    `${dateLabel(first)}, ${formatClock(event.start)} – ${dateLabel(dayKeyForEvent(event.end))}, ${formatClock(event.end)}`,
  ];
}

/** When and where an event is, above its note. App chrome: the note's text does not hold it. */
export function EventNote({ event, onEdit }: { event: CalendarEvent; onEdit: () => void }): ReactElement {
  return (
    <div data-tiddly-part="calendar:note" className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0 text-sm wrap-anywhere text-muted-foreground">
        {[...whenLabels(event), event.rrule && "Repeats", event.location, event.source].filter(Boolean).join(" · ")}
      </div>
      <Button type="button" onClick={onEdit}>
        Edit event
      </Button>
    </div>
  );
}
