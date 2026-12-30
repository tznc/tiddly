import { openUrl } from "@tauri-apps/plugin-opener";
import { type FormEvent, useCallback, useEffect, useState } from "react";

import { Badge } from "./components/badge";
import { Button } from "./components/button";
import { Input } from "./components/input";
import { Progress } from "./components/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./components/table";
import {
  type AiKeyStatus,
  type AiUsage,
  aiClearKey,
  aiHostedModels,
  aiKeyStatus,
  aiSetKey,
  aiTestConnection,
  aiUsage,
  type ByokProvider,
  type HostedModel,
} from "./lib/api";

/** Plans and billing are managed on the website, not in the app. */
const PRICING_URL = "https://tiddly.app/pricing/";
const ACCOUNT_URL = "https://tiddly.app/account/";

const KEY_PROVIDERS: { id: ByokProvider; label: string; placeholder: string }[] = [
  { id: "anthropic", label: "Anthropic", placeholder: "sk-ant-…" },
  { id: "openai", label: "OpenAI", placeholder: "sk-…" },
  { id: "openrouter", label: "OpenRouter", placeholder: "sk-or-…" },
  { id: "custom", label: "Custom endpoint", placeholder: "Optional" },
];

const origin = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
/** Per-token prices can be fractions of a cent per million: $0.125, $0.011. */
const rate = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 });
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
/** Opens the Sync panel, which signs in. */
const openSync = () => window.postMessage({ type: "tiddly:open-sync" }, "*");

/** `ai_usage` says this when no one is signed in; HTTP 401 is a session the server no longer accepts. */
const isSignedOut = (error: string) => error === "Sign in to use hosted models." || error.startsWith("HTTP 401");

const HostedPlan = ({
  usage,
  error,
  onRetry,
}: {
  usage: AiUsage | null;
  error: string | null;
  onRetry: () => void;
}) => {
  if (error && !isSignedOut(error)) {
    return (
      <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <span className="min-w-0 break-words">{error}</span>
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>Sign in to use Tiddly AI hosted models.</span>
        <Button size="sm" onClick={openSync}>
          Sign in
        </Button>
      </div>
    );
  }
  if (!usage) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (usage.plan === "free") {
    return (
      <div className="flex items-center justify-between gap-2 text-sm">
        <span>Hosted AI needs the Sync or Pro plan. Your own keys below still work.</span>
        <Button size="sm" onClick={() => void openUrl(PRICING_URL)}>
          See plans
        </Button>
      </div>
    );
  }
  const limit = usage.spendLimitUsd ?? 0;
  const spent = Math.max(0, usage.billedUsd - usage.includedUsd);
  const share = limit > 0 ? Math.min(1, spent / limit) : 1;
  return (
    <div className="space-y-2">
      <Progress aria-label="Tiddly AI spend" value={Math.round(share * 100)} />
      <div className="flex items-center justify-between gap-2 text-sm">
        <span>
          {usd(spent)} of {usd(limit)} this month{usage.resetsAt ? ` · resets ${day(usage.resetsAt)}` : ""}
        </span>
        <Button size="sm" variant="outline" onClick={() => void openUrl(ACCOUNT_URL)}>
          Manage billing
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Billed per token before tax. Calls stop at your monthly limit; change it on tiddly.app.
      </p>
    </div>
  );
};

const Price = ({ tiddly, list }: { tiddly: number | null; list: number | null }) =>
  tiddly === null ? (
    <>—</>
  ) : (
    <>
      <span className="block">{rate(tiddly)}</span>
      <span className="block text-xs text-muted-foreground">{rate(list ?? 0)}</span>
    </>
  );

const PriceTable = ({ models }: { models: HostedModel[] }) => (
  <Table aria-label="Model prices">
    <TableHeader>
      <TableRow>
        <TableHead>Model</TableHead>
        <TableHead className="text-right">Input</TableHead>
        <TableHead className="text-right">Output</TableHead>
        <TableHead className="text-right">Cache write</TableHead>
        <TableHead className="text-right">Cache read</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {models.map((m) => (
        <TableRow key={m.id}>
          <TableCell>
            <span className="block font-medium">{m.id}</span>
            <span className="block text-xs text-muted-foreground">{m.tier === "pro" ? "Pro" : "Sync"}</span>
          </TableCell>
          <TableCell className="text-right">
            <Price tiddly={m.tiddly.input} list={m.list.input} />
          </TableCell>
          <TableCell className="text-right">
            <Price tiddly={m.tiddly.output} list={m.list.output} />
          </TableCell>
          <TableCell className="text-right">
            <Price tiddly={m.tiddly.cacheWrite} list={m.list.cacheWrite} />
          </TableCell>
          <TableCell className="text-right">
            <Price tiddly={m.tiddly.cacheRead} list={m.list.cacheRead} />
          </TableCell>
        </TableRow>
      ))}
    </TableBody>
  </Table>
);

const KeyRow = ({
  provider,
  status,
  onChanged,
}: {
  provider: (typeof KEY_PROVIDERS)[number];
  status: AiKeyStatus | undefined;
  onChanged: () => void;
}) => {
  const [key, setKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const custom = provider.id === "custom";
  const savedUrl = status?.baseUrl;

  useEffect(() => setBaseUrl(savedUrl ?? ""), [savedUrl]);
  // The saved key stays only while the URL names the same server.
  const keepsKey = custom && status?.configured && origin(baseUrl) === origin(savedUrl ?? "");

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
      await aiSetKey(provider.id, key, custom ? baseUrl : undefined);
      setKey("");
      onChanged();
      return null;
    });
  };

  return (
    <form
      aria-label={provider.label}
      className="space-y-2 rounded-lg border border-border p-3"
      onSubmit={save}
      role="group"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{provider.label}</span>
        <Badge variant={status?.configured ? "default" : "outline"}>{status?.configured ? "Saved" : "Not set"}</Badge>
      </div>
      {custom && (
        <Input
          aria-label="Custom endpoint base URL"
          onChange={(event) => setBaseUrl(event.target.value)}
          placeholder="http://localhost:11434/v1"
          value={baseUrl}
        />
      )}
      <div className="flex gap-2">
        <Input
          aria-label={`${provider.label} API key`}
          autoComplete="off"
          onChange={(event) => setKey(event.target.value)}
          placeholder={keepsKey ? "Saved. Leave empty to keep it" : provider.placeholder}
          type="password"
          value={key}
        />
        <Button disabled={custom ? !baseUrl.trim() : !key.trim()} size="sm" type="submit">
          Save
        </Button>
      </div>
      {status?.configured && (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            type="button"
            onClick={() => void run(async () => `Connected · ${(await aiTestConnection(provider.id)).length} models`)}
          >
            Test
          </Button>
          <Button
            size="sm"
            variant="ghost"
            type="button"
            onClick={() =>
              void run(async () => {
                await aiClearKey(provider.id);
                onChanged();
                return null;
              })
            }
          >
            Remove
          </Button>
        </div>
      )}
      {note && <p className={note.error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{note.text}</p>}
    </form>
  );
};

/** The Settings dialog's AI tab: Tiddly AI hosted models and prices, and the user's own keys. */
export const AiSettings = () =>
  import.meta.env.MODE === "web" ? (
    <p className="text-sm text-muted-foreground">AI Agents needs the desktop app</p>
  ) : (
    <DesktopAiSettings />
  );

const DesktopAiSettings = () => {
  const [usage, setUsage] = useState<AiUsage | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [models, setModels] = useState<HostedModel[]>([]);
  const [statuses, setStatuses] = useState<AiKeyStatus[]>([]);

  const refreshKeys = useCallback(() => {
    aiKeyStatus().then(setStatuses, () => setStatuses([]));
  }, []);

  const loadHosted = useCallback(() => {
    setUsageError(null);
    aiUsage().then(setUsage, (error: unknown) => setUsageError(message(error)));
    aiHostedModels().then(setModels, () => setModels([]));
  }, []);

  useEffect(() => {
    loadHosted();
    refreshKeys();
  }, [loadHosted, refreshKeys]);

  return (
    <>
      <section className="space-y-2">
        <h3 className="text-sm font-medium">Tiddly AI</h3>
        <HostedPlan usage={usage} error={usageError} onRetry={loadHosted} />
      </section>
      {models.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Model prices</h3>
          <p className="text-xs text-muted-foreground">
            USD per million tokens: Tiddly's price, with the provider's list price below.
          </p>
          <PriceTable models={models} />
        </section>
      )}
      <section className="space-y-2">
        <h3 className="text-sm font-medium">Your API keys</h3>
        <p className="text-xs text-muted-foreground">Keys stay in this device's keychain.</p>
        {KEY_PROVIDERS.map((provider) => (
          <KeyRow
            key={provider.id}
            onChanged={refreshKeys}
            provider={provider}
            status={statuses.find((entry) => entry.provider === provider.id)}
          />
        ))}
      </section>
    </>
  );
};
