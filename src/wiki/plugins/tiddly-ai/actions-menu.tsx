import { Sparkles } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { Spinner } from "../components/ui/spinner";
import { SAVE_NOW_EVENT } from "../lib/save-now";
import {
  ACTION_SYSTEM_PROMPT,
  AI_ACTIONS,
  applyActionResult,
  buildActionPrompt,
  cleanReply,
  type AiActionId,
} from "./actions";
import type { AiProvider, TiddlyAiApi } from "./client";
import { readOrchestratorProvider } from "./orchestrator";

type Fields = Record<string, unknown>;

interface ActionHost {
  api: TiddlyAiApi;
  /** The fields of the note, or undefined when no note has its title. */
  getFields: (title?: string) => Fields | undefined;
  save: (updates: Fields) => void;
  /** Puts the note as it is now into its version history. */
  recordVersion: () => Promise<void>;
  /** Says something where it stays visible when the note is not on screen. */
  notify?: (message: string) => void;
}

/** One action on one note, from its start until the user is done with the reply. */
interface ActionRun {
  id: AiActionId;
  host: ActionHost;
  sent?: Fields;
  abort: AbortController;
  busy: boolean;
  reply?: string;
  error?: string;
}

// Kept here because TiddlyWiki removes the menu and the panel while a run goes on.
const runs = new Map<string, ActionRun>();
const listeners = new Set<() => void>();
/** How many panels show each note's run. */
const panels = new Map<string, number>();

const subscribeRuns = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const set = (title: string, run: ActionRun | undefined) => {
  if (run) runs.set(title, run);
  else runs.delete(title);
  listeners.forEach((listener) => listener());
};

/** Applies `change` to the run, unless it was stopped or another one took its place. */
const update = (title: string, abort: AbortController, change: Partial<ActionRun>) => {
  const run = runs.get(title);
  if (run?.abort === abort) set(title, { ...run, ...change });
};

/** Stops the run, or throws away its reply. */
export const dismissRun = (title: string) => {
  runs.get(title)?.abort.abort();
  set(title, undefined);
};

/** The note as it is now, after open editors write what they still hold back. */
const readNote = (host: ActionHost) => {
  window.dispatchEvent(new Event(SAVE_NOW_EVENT));
  return host.getFields();
};

/** Own-key model lists also name models that do not write text. */
const NOT_TEXT = /embed|tts|audio|image|realtime|transcri|moderation|search/i;

/** What runs an action: the orchestrator's program, or if it is missing, a ready own key or the hosted service. */
const actionTarget = async (host: ActionHost): Promise<{ provider: AiProvider; model?: string }> => {
  const chosen = readOrchestratorProvider({
    getTiddler: (title) => {
      const fields = host.getFields(title);
      return fields && { fields };
    },
  });
  const { api } = host;
  if ((await api.status(chosen)).available) return { provider: chosen };
  const keys = (await api.keys?.status().catch(() => [])) ?? [];
  for (const { provider } of keys.filter((key) => key.configured)) {
    const ids = (await api.listModels?.(provider).catch(() => [])) ?? [];
    // OpenAI lists its models in no useful order, so take one of its chat family.
    // Its instruct model does not chat; a local server's instruct models do.
    const model = ids.find(
      (id) => !NOT_TEXT.test(id) && (provider !== "openai" || (id.startsWith("gpt-") && !id.includes("instruct"))),
    );
    if (model) return { provider, model };
  }
  // Signed out, the list fails; on the free plan every model is locked.
  const hosted = (await api.hostedModels?.().catch(() => [])) ?? [];
  const model = hosted.find((entry) => !entry.locked)?.id;
  // With nothing ready, the program's own error says what is missing.
  return model ? { provider: "hosted", model } : { provider: chosen };
};

const messageOf = (caught: unknown) => (caught instanceof Error ? caught.message : String(caught));

const GONE = "The note was removed or renamed while the AI worked. Nothing was saved.";
const CHANGED = "The note changed while the AI worked. Nothing was saved.";

const startAction = async (title: string, id: AiActionId, host: ActionHost): Promise<void> => {
  dismissRun(title);
  const abort = new AbortController();
  set(title, { id, host, abort, busy: true });
  const report = (message: string) => {
    if (!abort.signal.aborted && !panels.get(title)) host.notify?.(message);
  };
  try {
    const sent = readNote(host);
    if (!sent) throw new Error("There is no note to work on.");
    const prompt = buildActionPrompt(id, sent, host.getFields);
    const target = await actionTarget(host);
    if (abort.signal.aborted) return;
    const reply = await host.api.complete(prompt, {
      ...target,
      // Text in the note must not be able to make an agent edit files.
      textOnly: true,
      systemPrompt: ACTION_SYSTEM_PROMPT,
      signal: abort.signal,
    });
    if (abort.signal.aborted) return;
    const now = readNote(host);
    if (!now) throw new Error(GONE);
    if (id === "tags") {
      if (now.text !== sent.text) throw new Error(CHANGED);
      host.save(applyActionResult(id, now, reply));
      set(title, undefined);
      return;
    }
    update(title, abort, { sent, busy: false, reply: cleanReply(sent, reply) });
    report(`The AI reply is ready on "${title}".`);
  } catch (caught) {
    update(title, abort, { busy: false, error: messageOf(caught) });
    report(messageOf(caught));
  }
};

/** Writes the reply into the note: "Replace note" for a rewrite, "Add to note" for a summary. */
const acceptReply = async (title: string): Promise<void> => {
  const run = runs.get(title);
  if (!run?.reply || run.busy) return;
  const { abort, host, id, reply, sent } = run;
  update(title, abort, { busy: true, error: undefined });
  /** The note, if the reply still fits it. A summary goes on top of later edits; a rewrite would undo them. */
  const target = () => {
    const now = readNote(host);
    // Another wiki can have a note with this title.
    if (!now || String(now.created) !== String(sent?.created)) throw new Error(GONE);
    if (id === "rewrite" && now.text !== sent?.text) throw new Error(CHANGED);
    return now;
  };
  try {
    if (id === "rewrite") {
      target();
      await host.recordVersion();
    }
    if (abort.signal.aborted) return;
    host.save(applyActionResult(id, target(), reply));
    set(title, undefined);
  } catch (caught) {
    update(title, abort, { busy: false, error: messageOf(caught) });
  }
};

/** The progress, reply and errors of an AI action, at the top of the note it works on. */
export function AiActionPanel({ title }: { title: string }): ReactElement | null {
  const run = useSyncExternalStore(subscribeRuns, () => runs.get(title));
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    panels.set(title, (panels.get(title) ?? 0) + 1);
    return () => void panels.set(title, (panels.get(title) ?? 1) - 1);
  }, [title]);

  if (!run) return null;
  const { id, busy, reply, error } = run;
  const label = AI_ACTIONS.find((action) => action.id === id)?.label;

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(text);
  };

  return (
    <Card aria-label={`AI: ${label}`} className="my-2 flex flex-col gap-2 p-3 text-sm" role="region">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      {reply && <div className="max-h-64 overflow-auto whitespace-pre-wrap break-words">{reply}</div>}
      {error && (
        <div className="text-destructive" role="alert">
          {error}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!reply && busy && (
          <>
            <Spinner aria-hidden className="size-3" role="presentation" />
            <span className="text-muted-foreground">Working…</span>
            <Button onClick={() => dismissRun(title)} type="button">
              Stop
            </Button>
          </>
        )}
        {reply && (
          <>
            <Button disabled={busy} onClick={() => void acceptReply(title)} type="button">
              {id === "rewrite" ? "Replace note" : "Add to note"}
            </Button>
            {id === "summarize" && (
              <Button onClick={() => void copy(reply)} type="button">
                {copied === reply ? "Copied" : "Copy"}
              </Button>
            )}
          </>
        )}
        {(reply || !busy) && (
          <Button onClick={() => dismissRun(title)} type="button" variant="ghost">
            {reply && id === "rewrite" ? "Cancel" : "Close"}
          </Button>
        )}
      </div>
    </Card>
  );
}

interface AiActionsMenuProps extends ActionHost {
  title: string;
  /** Closes the note's More menu, which would cover the panel. */
  onStart?: () => void;
}

/** View-toolbar menu that starts an AI action on one note. `AiActionPanel` shows how it goes. */
export function AiActionsMenu({ title, onStart, ...host }: AiActionsMenuProps): ReactElement {
  const [open, setOpen] = useState(false);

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
            key={action.id}
            onClick={() => {
              setOpen(false);
              onStart?.();
              void startAction(title, action.id, host);
            }}
            type="button"
            variant="ghost"
          >
            {action.label}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
