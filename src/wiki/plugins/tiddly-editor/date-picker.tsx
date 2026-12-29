import { createRoot } from "react-dom/client";

import { CalendarContent } from "../components/date-field";
import { Popover, PopoverAnchor } from "../components/ui/popover";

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
  const rect = new DOMRect(at.left, at.top, 0, at.bottom - at.top);
  return (
    <Popover open>
      <PopoverAnchor virtualRef={{ current: { getBoundingClientRect: () => rect } }} />
      <CalendarContent
        aria-label={`${label} date`}
        className="tiddly-org-date-picker"
        clearable
        heading={label}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={() => onClose(false)}
        onInteractOutside={() => onClose(true)}
        onPick={onPick}
        selected={selected}
      />
    </Popover>
  );
}

/** Shows the date picker and returns a function that takes it away. */
export const mountDatePicker = (props: DatePickerProps): (() => void) => {
  const root = createRoot(document.createElement("div"));
  root.render(<DatePicker {...props} />);
  return () => root.unmount();
};
