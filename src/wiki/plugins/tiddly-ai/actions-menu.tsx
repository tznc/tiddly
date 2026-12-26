import { Sparkles } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { Spinner } from "../components/ui/spinner";
import { SAVE_NOW_EVENT } from "../lib/save-now";
import { ACTION_SYSTEM_PROMPT, AI_ACTIONS, applyActionResult, buildActionPrompt, type AiActionId } from "./actions";
import type { TiddlyAiApi } from "./client";

interface AiActionsMenuProps {
  api: TiddlyAiApi;
  /** The fields of the note, or undefined when no note has its title. */
  getFields: (title?: string) => Record<string, unknown> | undefined;
  save: (updates: Record<string, unknown>) => void;
  /** Says an error where it stays visible after the menu closes. */
  notify?: (message: string) => void;
}

/** View-toolbar menu that runs a Claude Code action on one tiddler and saves the reply into it. */
export function AiActionsMenu({ api, getFields, save, notify }: AiActionsMenuProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState<AiActionId | null>(null);
  const [error, setError] = useState<string | null>(null);

  // TiddlyWiki removes this menu when the More menu closes or the note goes, while the run goes on.
  const shown = useRef(false);
  useEffect(() => {
    shown.current = open;
    return () => {
      shown.current = false;
    };
  }, [open]);

  /** The note as it is now, after open editors write what they still hold back. */
  const readNote = () => {
    window.dispatchEvent(new Event(SAVE_NOW_EVENT));
    return getFields();
  };

  const runAction = async (id: AiActionId) => {
    setRunning(id);
    setError(null);
    try {
      const sent = readNote();
      if (!sent) throw new Error("There is no note to work on.");
      const prompt = buildActionPrompt(id, sent, getFields);
      const reply = await api.complete(prompt, {
        systemPrompt: ACTION_SYSTEM_PROMPT,
      });
      const now = readNote();
      if (!now) throw new Error("The note was removed or renamed while the AI worked. Nothing was saved.");
      if (now.text !== sent.text) throw new Error("The note changed while the AI worked. Nothing was saved.");
      save(applyActionResult(id, now, reply));
      setOpen(false);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      setError(message);
      if (!shown.current) notify?.(message);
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
