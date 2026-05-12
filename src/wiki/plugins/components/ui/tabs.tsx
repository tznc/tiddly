import type { ButtonHTMLAttributes, ReactNode } from "react";

import { cn } from "../../lib/utils";

export function Tabs({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("flex items-stretch", className)}>{children}</div>;
}

export function TabsTrigger({ active, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      className={cn(
        "relative flex cursor-pointer items-center gap-1.5 px-2 py-[9px] text-[11.5px] font-medium text-[#6a6760]",
        active && "text-[#1a1916] after:absolute after:right-1 after:bottom-0 after:left-1 after:h-[1.5px] after:rounded-t-[2px] after:bg-[#1f6f4f] after:content-['']",
        className,
      )}
      {...props}
    />
  );
}
