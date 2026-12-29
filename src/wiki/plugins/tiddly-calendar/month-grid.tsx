import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactElement } from "react";
import { DayPicker, type Matcher } from "react-day-picker";
import { formatDayKeyLocal } from "./calendar-core";

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat(undefined, options);
  return (date: Date): string => formatter.format(date);
};
const monthInWords = format({ month: "long", year: "numeric" });
const dayInWords = format({ weekday: "long", day: "numeric", month: "long", year: "numeric" });

const NAV_BUTTON =
  "inline-flex size-(--icon-button) cursor-pointer items-center justify-center rounded-md text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:pointer-events-none aria-disabled:opacity-40";
const MARK =
  "after:pointer-events-none after:absolute after:bottom-0.5 after:left-1/2 after:size-1.5 after:-translate-x-1/2 after:rounded-full after:border after:border-primary";

export interface MonthGridDay {
  /** Follows the date in the day's spoken label. */
  label?: string;
  /** A dot below the number: filled or only its outline. */
  mark?: "filled" | "outline";
  disabled?: boolean;
}

interface MonthGridProps {
  /** Any date in the month that shows. */
  month: Date;
  onMonthChange: (month: Date) => void;
  /** The first and last month to page to. */
  startMonth?: Date;
  endMonth?: Date;
  today: Date;
  /** The chosen day. */
  selected?: Date;
  /** Focus the chosen day, or today, on mount. */
  autoFocus?: boolean;
  /** Days are local `YYYY-MM-DD` keys. */
  describeDay: (day: string) => MonthGridDay;
  onSelectDay: (day: string) => void;
}

/** One month of days, weeks from Monday. */
export function MonthGrid({ today, describeDay, onSelectDay, selected, ...rest }: MonthGridProps): ReactElement {
  const matching =
    (test: (day: MonthGridDay) => boolean): Matcher =>
    (date) =>
      test(describeDay(formatDayKeyLocal(date)));
  return (
    <DayPicker
      {...rest}
      mode="single"
      selected={selected}
      onSelect={() => {}}
      weekStartsOn={1}
      today={today}
      onDayClick={(date) => onSelectDay(formatDayKeyLocal(date))}
      disabled={matching((day) => Boolean(day.disabled))}
      modifiers={{
        filled: matching((day) => day.mark === "filled"),
        outline: matching((day) => day.mark === "outline"),
      }}
      modifiersClassNames={{ filled: `${MARK} after:bg-primary`, outline: MARK }}
      formatters={{ formatCaption: monthInWords, formatWeekdayName: format({ weekday: "short" }) }}
      labels={{
        labelGrid: monthInWords,
        labelWeekday: format({ weekday: "long" }),
        labelDayButton: (date) =>
          [dayInWords(date), describeDay(formatDayKeyLocal(date)).label].filter(Boolean).join(", "),
      }}
      components={{
        Chevron: MonthChevron,
      }}
      classNames={{
        months: "relative",
        month_caption: "flex h-8 items-center px-1 text-sm font-semibold text-foreground",
        nav: "absolute top-0 right-0 flex",
        button_previous: NAV_BUTTON,
        button_next: NAV_BUTTON,
        month_grid: "mt-2 w-full table-fixed border-collapse",
        weekday: "h-8 p-0 text-center text-xs font-normal text-muted-foreground",
        day: "relative p-0 text-center",
        hidden: "invisible",
        day_button:
          "inline-flex h-9 w-full cursor-pointer items-center justify-center rounded-md pb-1 text-sm text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:text-muted-foreground disabled:opacity-60",
        selected: "[&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary/90",
        today: "[&>button]:font-bold [&>button]:ring-1 [&>button]:ring-border",
      }}
    />
  );
}

function MonthChevron({ orientation }: { orientation?: "up" | "down" | "left" | "right" }): ReactElement {
  const Icon = orientation === "left" ? ChevronLeft : ChevronRight;
  return <Icon className="size-4" aria-hidden />;
}
