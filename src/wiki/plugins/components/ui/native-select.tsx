import { ChevronDownIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { cn } from "../../lib/utils";

function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return (
    <div className="relative w-fit">
      <select
        className={cn(
          "h-8 w-full min-w-0 cursor-pointer appearance-none rounded-md border border-input bg-transparent py-1 pr-8 pl-2.5 text-xs shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...props}
      />
      <ChevronDownIcon
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  );
}

function NativeSelectOption(props: ComponentProps<"option">) {
  return <option {...props} />;
}

export { NativeSelect, NativeSelectOption };
