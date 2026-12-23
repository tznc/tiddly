import { forwardRef, useEffect, type ReactElement } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button, type ButtonProps } from "../plugins/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../plugins/components/ui/tooltip";
import { cn } from "../plugins/lib/utils";
import { registerPaletteCommands } from "../plugins/tiddly-cmdk/commands";
import { isDetailsPanelShortcut, toggleDetailsPanel, useDetailsPanelOpen } from "./details-panel";

declare const $tw: Record<string, unknown>;

/** A tab on the right edge of the window, above the agent dock. An open dock covers it. */
export const EdgeTab = forwardRef<HTMLButtonElement, ButtonProps>(function EdgeTab({ className, ...props }, ref) {
  return (
    <Button
      ref={ref}
      type="button"
      className={cn(
        "fixed right-0 bottom-[56px] z-30 h-[44px] w-[28px] justify-center rounded-l-full rounded-r-none border-r-0 border-border p-0 shadow-md pointer-coarse:w-[44px]",
        className,
      )}
      {...props}
    />
  );
});

/** The edge tab, ⌘\ and the palette entry for the details panel. Render it only on a page with details. */
export const DetailsPanelToggle = (): ReactElement => {
  const isOpen = useDetailsPanelOpen();
  const label = isOpen ? "Hide details panel" : "Show details panel";

  useEffect(() => {
    const register = (disabled: boolean) =>
      registerPaletteCommands($tw, [
        { id: "tiddly-details-panel", label, scope: "app", disabled, run: toggleDetailsPanel },
      ]);
    register(false);
    return () => register(true);
  }, [label]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isDetailsPanelShortcut(event)) return;
      event.preventDefault();
      if (!event.repeat) toggleDetailsPanel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <TooltipProvider delayDuration={400}>
      <Tooltip>
        <TooltipTrigger asChild>
          <EdgeTab
            aria-label="Details panel"
            aria-expanded={isOpen}
            // Keeps the caret in the note being edited.
            onMouseDown={(event) => event.preventDefault()}
            onClick={toggleDetailsPanel}
          >
            {isOpen ? <ChevronRight aria-hidden /> : <ChevronLeft aria-hidden />}
          </EdgeTab>
        </TooltipTrigger>
        <TooltipContent side="left">
          {label} ({/Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘\\" : "Ctrl+\\"})
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};
