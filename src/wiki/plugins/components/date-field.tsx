import { CalendarDays } from "lucide-react";
import { type ComponentProps, useState } from "react";

import { cn } from "../lib/utils";
import { MonthGrid } from "../tiddly-calendar/month-grid";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

interface CalendarContentProps extends ComponentProps<typeof PopoverContent> {
  /** What the date is for, shown above the calendar. */
  heading: string;
  selected?: Date;
  /** A `YYYY-MM-DD` day, or an empty string to clear the date. */
  onPick: (day: string) => void;
  clearable?: boolean;
  /** The first day that can be picked. */
  min?: string;
}

/** A calendar in a popover. It opens on the chosen day, or on today. */
export function CalendarContent({
  heading,
  selected,
  onPick,
  clearable,
  min = "",
  className,
  ...props
}: CalendarContentProps) {
  const today = new Date();
  const [month, setMonth] = useState(selected ?? today);
  return (
    <PopoverContent
      className={cn(
        "z-[9999] max-w-[calc(100vw-16px)] p-3 pointer-coarse:w-[340px] pointer-coarse:[&_td>button]:h-[44px]",
        className,
      )}
      collisionPadding={8}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        // The one day that Tab reaches: the chosen one, or today.
        (event.target as HTMLElement).querySelector<HTMLElement>('td button[tabindex="0"]')?.focus();
      }}
      {...props}
    >
      <div className="mb-2 flex items-center justify-between px-1 text-sm text-muted-foreground">
        {heading}
        {clearable && (
          <Button className="h-7 px-2 pointer-coarse:h-[44px]" onClick={() => onPick("")} type="button" variant="ghost">
            Clear
          </Button>
        )}
      </div>
      <MonthGrid
        describeDay={(day) => ({ disabled: day < min })}
        month={month}
        onMonthChange={setMonth}
        onSelectDay={onPick}
        selected={selected}
        today={today}
      />
    </PopoverContent>
  );
}

interface DateFieldProps {
  label: string;
  /** A local `YYYY-MM-DD` day, or an empty string. */
  value: string;
  onChange: (day: string) => void;
  clearable?: boolean;
  min?: string;
  className?: string;
}

/** A date in a form: a button that says the date and opens the calendar. */
export function DateField({ label, value, onChange, clearable, min, className }: DateFieldProps) {
  const [open, setOpen] = useState(false);
  const selected = value ? new Date(`${value}T00:00`) : undefined;
  const words =
    selected?.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) ??
    "Pick a date";
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <Button
          aria-label={`${label}: ${words}`}
          className={cn(
            "w-full justify-start whitespace-nowrap font-normal",
            !selected && "text-muted-foreground",
            className,
          )}
          type="button"
        >
          <CalendarDays aria-hidden />
          {words}
        </Button>
      </PopoverTrigger>
      <CalendarContent
        aria-label={label}
        clearable={clearable}
        heading={label}
        min={min}
        onPick={(day) => {
          onChange(day);
          setOpen(false);
        }}
        selected={selected}
      />
    </Popover>
  );
}
