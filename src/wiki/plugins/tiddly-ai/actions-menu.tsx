import { Sparkles } from "lucide-react";
import { useState, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { Spinner } from "../components/ui/spinner";
import { ACTION_SYSTEM_PROMPT, AI_ACTIONS, applyActionResult, buildActionPrompt, type AiActionId } from "./actions";
import type { TiddlyAiApi } from "./client";

interface AiActionsMenuProps {
  api: TiddlyAiApi;
  getFields: () => Record<string, unknown>;
  save: (updates: Record<string, unknown>) => void;
}

/** View-toolbar menu that runs a Claude Code action on one tiddler and saves the reply into it. */
export function AiActionsMenu({ api, getFields, save }: AiActionsMenuProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState<AiActionId | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runAction = async (id: AiActionId) => {
    setRunning(id);
    setError(null);
    try {
      const fields = getFields();
      const reply = await api.complete(buildActionPrompt(id, fields), { systemPrompt: ACTION_SYSTEM_PROMPT });
      save(applyActionResult(id, fields, reply));
      setOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRunning(null);
    }
  };

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button aria-label="AI actions" className="tc-btn-invisible tc-popup-keep" title="AI actions" type="button">
          <Sparkles />
        </button>
      </PopoverTrigger>
      {/* TiddlyWiki closes the note's More menu on a click outside it, and this opens from there. */}
      <PopoverContent align="end" className="z-[1100] w-48 p-1" onClick={(event) => event.stopPropagation()}>
        {AI_ACTIONS.map((action) => (
          <Button
            className="w-full justify-start px-2 py-1 text-xs"
            disabled={running !== null}
            key={action.id}
            onClick={() => void runAction(action.id)}
            type="button"
            variant="ghost"
          >
            {action.label}
          </Button>
        ))}
        {running && (
          <div className="flex items-center gap-1.5 px-2 py-1 text-xs text-muted-foreground">
            <Spinner aria-hidden className="size-3" role="presentation" />
            Working…
          </div>
        )}
        {error && <div className="px-2 py-1 text-xs text-destructive">{error}</div>}
      </PopoverContent>
    </Popover>
  );
}
