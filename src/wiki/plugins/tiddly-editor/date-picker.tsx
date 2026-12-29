import { useState } from "react";
import { createRoot } from "react-dom/client";

import { Button } from "../components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "../components/ui/popover";
import { MonthGrid } from "../tiddly-calendar/month-grid";

interface DatePickerProps {
  at: { left: number; top: number; bottom: number };
  label: string;
  /** The day the field holds, if it holds one. */
  selected?: Date;
  /** A `YYYY-MM-DD` day, or an empty string to clear the date. */
  onPick: (day: string) => void;
  /** `leave` is true when the focus already went elsewhere. */
  onClose: (leave: boolean) => void;
}

function DatePicker({ at, label, selected, onPick, onClose }: DatePickerProps) {
  const today = new Date();
  const [month, setMonth] = useState(selected ?? today);
  const rect = new DOMRect(at.left, at.top, 0, at.bottom - at.top);
  return (
    <Popover open>
      <PopoverAnchor virtualRef={{ current: { getBoundingClientRect: () => rect } }} />
      <PopoverContent
        aria-label={`${label} date`}
        className="tiddly-org-date-picker z-[9999] p-3 max-w-[calc(100vw-16px)] pointer-coarse:w-[340px] pointer-coarse:[&_td>button]:h-[44px]"
        collisionPadding={8}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={() => onClose(false)}
        onInteractOutside={() => onClose(true)}
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <div className="mb-2 flex items-center justify-between px-1 text-sm text-muted-foreground">
          {label}
          <Button className="h-7 px-2 pointer-coarse:h-[44px]" onClick={() => onPick("")} variant="ghost">
            Clear
          </Button>
        </div>
        <MonthGrid
          autoFocus
          describeDay={() => ({})}
          month={month}
          onMonthChange={setMonth}
          onSelectDay={onPick}
          selected={selected}
          today={today}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Shows the date picker and returns a function that takes it away. */
export const mountDatePicker = (props: DatePickerProps): (() => void) => {
  const root = createRoot(document.createElement("div"));
  root.render(<DatePicker {...props} />);
  return () => root.unmount();
};
