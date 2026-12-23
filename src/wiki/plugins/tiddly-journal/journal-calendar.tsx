import { type ReactElement, useState } from "react";
import { MonthGrid, type MonthGridDay } from "../tiddly-calendar/month-grid";
import { dateOfDay, type DayState, type Journal, journalProgress, stateOfDay } from "./journal-core";

const monthName = new Intl.DateTimeFormat(undefined, { month: "long" });

const DAY: Record<DayState, MonthGridDay> = {
  written: { label: "written", mark: "filled" },
  missed: { label: "missed, write it now", mark: "outline" },
  today: { label: "not written yet" },
  future: { label: "in the future", disabled: true },
  before: { disabled: true },
};

interface JournalCalendarProps {
  journal: Journal;
  today: string;
  onSelectDay: (day: string) => void;
}

export function JournalCalendar({ journal, today, onSelectDay }: JournalCalendarProps): ReactElement {
  // Follows today into a new month until someone pages to another one.
  const [month, setMonth] = useState<Date>();
  const first = [...journal.days.keys()].at(-1) ?? today;
  const { streak, month: written } = journalProgress(journal, today);
  const progress = [
    streak > 1 ? `${streak} days in a row` : "",
    written > 0 ? `${written} ${written === 1 ? "day" : "days"} in ${monthName.format(dateOfDay(today))}` : "",
  ].filter(Boolean);
  return (
    <div>
      <MonthGrid
        month={month ?? dateOfDay(today)}
        onMonthChange={setMonth}
        startMonth={dateOfDay(first < today ? first : today)}
        endMonth={dateOfDay(today)}
        today={dateOfDay(today)}
        describeDay={(day) => DAY[stateOfDay(journal, day, today)]}
        onSelectDay={onSelectDay}
      />
      <div className="mt-3 flex gap-4 px-1 text-xs text-muted-foreground" aria-hidden>
        <span className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full border border-primary bg-primary" /> Written
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full border border-primary" /> Missed
        </span>
      </div>
      {progress.length > 0 ? (
        <p className="mt-3 mb-0 px-1 text-xs text-muted-foreground">{progress.join(" · ")}</p>
      ) : null}
    </div>
  );
}
