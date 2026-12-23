import { forwardRef, useEffect, type ReactElement } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button, type ButtonProps } from "../plugins/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../plugins/components/ui/tooltip";
import { cn } from "../plugins/lib/utils";
import { registerPaletteCommands } from "../plugins/tiddly-cmdk/commands";
import { isDetailsPanelShortcut, toggleDetailsPanel, useDetailsPanelOpen } from "./details-panel";

declare const $tw: Record<string, unknown>;

/** A tab on the right edge of the window, beside the top of the note. */
export const EdgeTab = forwardRef<HTMLButtonElement, ButtonProps>(function EdgeTab({ className, ...props }, ref) {
  return (
    <Button
      ref={ref}
      type="button"
      className={cn(
        "absolute top-[60px] right-0 z-30 h-[44px] w-[28px] justify-center rounded-l-full rounded-r-none border-r-0 border-border p-0 shadow-md pointer-coarse:w-[44px]",
        className,
      )}
      {...props}
    />
  );
});

/**
 * The button, ⌘\ and the palette entry for the details panel. Render it only on a page with details.
 * One button in both places, so it keeps the focus: a tab while the panel is hidden, and in the panel's row of tabs
 * while it is open.
 */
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
            variant={isOpen ? "ghost" : "default"}
            size={isOpen ? "icon" : "default"}
            className={cn(
              isOpen &&
                "top-[6px] right-[8px] size-(--icon-button) rounded-md border-0 text-muted-foreground shadow-none pointer-coarse:top-0 pointer-coarse:right-0 focus-visible:ring-inset",
            )}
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
