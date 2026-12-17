import { useCallback, useEffect, useState, type FormEvent, type ReactElement } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Progress } from "../components/ui/progress";
import type { AiKeyStatus, AiUsage, ByokProvider, TiddlyAiApi } from "./client";

const KEY_PROVIDERS: { id: ByokProvider; label: string; placeholder: string }[] = [
  { id: "anthropic", label: "Anthropic", placeholder: "sk-ant-…" },
  { id: "openai", label: "OpenAI", placeholder: "sk-…" },
  { id: "openrouter", label: "OpenRouter", placeholder: "sk-or-…" },
  { id: "custom", label: "Custom endpoint", placeholder: "Optional" },
];

/** Upgrade prompt shows from this share of the free budget. */
const NEAR_LIMIT = 0.8;

/** Opens the Sync panel in the shell: sign-in and the subscription. */
const openSync = () => window.parent.postMessage({ type: "tiddly:open-sync" }, "*");

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const count = (n: number) => n.toLocaleString("en-US");

function UsageMeter({ api }: { api: TiddlyAiApi }): ReactElement {
  const [usage, setUsage] = useState<AiUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (api.usage?.() ?? Promise.reject(new Error("Usage is unavailable."))).then(
      (value) => !cancelled && setUsage(value),
      (reason: unknown) => !cancelled && setError(message(reason)),
    );
    return () => {
      cancelled = true;
    };
  }, [api]);

  if (error) {
    return (
      <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>Sign in to use Tiddly AI hosted models.</span>
        <Button onClick={openSync} className="h-7 px-2.5 text-xs" type="button">
          Sign in
        </Button>
      </div>
    );
  }
  if (!usage) return <p className="text-sm text-muted-foreground">Loading usage…</p>;
  if (usage.limitTokens === null) {
    return <p className="text-sm">{count(usage.usedTokens)} tokens this month · no limit</p>;
  }
  const share = usage.limitTokens > 0 ? Math.min(1, usage.usedTokens / usage.limitTokens) : 1;
  return (
    <div className="space-y-2">
      <Progress aria-label="Tiddly AI usage" value={Math.round(share * 100)} />
      <div className="flex items-center justify-between gap-2 text-sm">
        <span>
          {count(usage.usedTokens)} of {count(usage.limitTokens)} tokens this month
        </span>
        {share >= NEAR_LIMIT && (
          <Button onClick={openSync} className="h-7 px-2.5 text-xs" type="button">
            Upgrade
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {share >= 1 ? "Free budget used up. " : ""}Upgrade for every model, metered with no monthly limit.
      </p>
    </div>
  );
}

function KeyRow({
  api,
  provider,
  status,
  onChanged,
}: {
  api: TiddlyAiApi;
  provider: (typeof KEY_PROVIDERS)[number];
  status: AiKeyStatus | undefined;
  onChanged: () => void;
}): ReactElement {
  const [key, setKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const custom = provider.id === "custom";

  const run = async (action: () => Promise<string | null>) => {
    setNote(null);
    try {
      const text = await action();
      if (text) setNote({ text, error: false });
    } catch (error) {
      setNote({ text: message(error), error: true });
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api.keys?.set(provider.id, key, custom ? baseUrl : undefined);
      setKey("");
      onChanged();
      return null;
    });
  };

  return (
    <form aria-label={provider.label} className="space-y-2 rounded-lg border border-border p-3" onSubmit={save} role="group">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{provider.label}</span>
        <Badge className={status?.configured ? undefined : "bg-transparent text-muted-foreground ring-1 ring-border"}>{status?.configured ? "Saved" : "Not set"}</Badge>
      </div>
      {custom && (
        <Input
          aria-label="Custom endpoint base URL"
          onChange={(event) => setBaseUrl(event.target.value)}
          placeholder={status?.baseUrl ?? "http://localhost:11434/v1"}
          value={baseUrl}
        />
      )}
      <div className="flex gap-2">
        <Input
          aria-label={`${provider.label} API key`}
          autoComplete="off"
          onChange={(event) => setKey(event.target.value)}
          placeholder={provider.placeholder}
          type="password"
          value={key}
        />
        <Button disabled={custom ? !baseUrl.trim() : !key.trim()} className="h-7 px-2.5 text-xs" type="submit">
          Save
        </Button>
      </div>
      {status?.configured && (
        <div className="flex gap-2">
          <Button
            onClick={() =>
              void run(async () => `Connected · ${(await (api.listModels?.(provider.id) ?? Promise.resolve([]))).length} models`)
            }
            className="h-7 border border-border px-2.5 text-xs"
            type="button"
            variant="ghost"
          >
            Test
          </Button>
          <Button
            onClick={() =>
              void run(async () => {
                await api.keys?.clear(provider.id);
                onChanged();
                return null;
              })
            }
            className="h-7 px-2.5 text-xs"
            type="button"
            variant="ghost"
          >
            Remove
          </Button>
        </div>
      )}
      {note && <p className={note.error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{note.text}</p>}
    </form>
  );
}

/** Hosted usage and the user's own provider keys. */
export function AiSettingsDialog({
  api,
  open,
  onOpenChange,
}: {
  api: TiddlyAiApi;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): ReactElement {
  const [statuses, setStatuses] = useState<AiKeyStatus[]>([]);
  const refresh = useCallback(() => {
    api.keys?.status().then(setStatuses, () => setStatuses([]));
  }, [api]);
  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>AI providers</DialogTitle>
          <DialogDescription>Tiddly AI hosted models, or your own API keys. Keys stay in this device's keychain.</DialogDescription>
        </DialogHeader>
        {open && (
          <>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">Tiddly AI</h3>
              <UsageMeter api={api} />
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">Your API keys</h3>
              {KEY_PROVIDERS.map((provider) => (
                <KeyRow
                  api={api}
                  key={provider.id}
                  onChanged={refresh}
                  provider={provider}
                  status={statuses.find((entry) => entry.provider === provider.id)}
                />
              ))}
            </section>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
