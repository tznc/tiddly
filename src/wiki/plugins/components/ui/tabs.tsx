import type { ButtonHTMLAttributes, ReactNode } from "react";

import { cn } from "../../lib/utils";

export function Tabs({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("flex items-stretch", className)}>{children}</div>;
}

export function TabsTrigger({
  active,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      className={cn(
        "relative flex cursor-pointer items-center gap-1.5 px-2 py-[9px] text-[11.5px] font-medium text-muted-foreground",
        active &&
          "text-foreground after:absolute after:right-1 after:bottom-0 after:left-1 after:h-[1.5px] after:rounded-t-[2px] after:bg-primary after:content-['']",
        className,
      )}
      // A button with the tab role says this with aria-selected.
      aria-pressed={props.role === "tab" ? undefined : active}
      {...props}
    />
  );
}
