import { useEffect, type ReactElement } from "react";
import { PanelRight } from "lucide-react";

import { Button } from "../plugins/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../plugins/components/ui/tooltip";
import { registerPaletteCommands } from "../plugins/tiddly-cmdk/commands";
import { isDetailsPanelShortcut, toggleDetailsPanel, useDetailsPanelOpen } from "./details-panel";

declare const $tw: Record<string, unknown>;

/** The header button, ⌘\ and the palette entry for the details panel. All are off on a page without details. */
export const DetailsPanelToggle = ({ hasDetails }: { hasDetails: boolean }): ReactElement => {
  const isOpen = useDetailsPanelOpen();
  const label = isOpen ? "Hide details panel" : "Show details panel";

  useEffect(() => {
    const register = (disabled: boolean) =>
      registerPaletteCommands($tw, [
        { id: "tiddly-details-panel", label, scope: "app", disabled, run: toggleDetailsPanel },
      ]);
    register(!hasDetails);
    return () => register(true);
  }, [label, hasDetails]);

  useEffect(() => {
    if (!hasDetails) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isDetailsPanelShortcut(event)) return;
      event.preventDefault();
      if (!event.repeat) toggleDetailsPanel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasDetails]);

  return (
    <TooltipProvider delayDuration={400}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            className="tb-icon tb-icon-only shrink-0 [-webkit-app-region:no-drag]"
            type="button"
            aria-label="Details panel"
            aria-expanded={hasDetails && isOpen}
            disabled={!hasDetails}
            // Keeps the caret in the note being edited.
            onMouseDown={(event) => event.preventDefault()}
            onClick={toggleDetailsPanel}
          >
            <PanelRight aria-hidden className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {label} ({/Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘\\" : "Ctrl+\\"})
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};
