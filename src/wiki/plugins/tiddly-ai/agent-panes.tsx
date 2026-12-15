import { ChevronDown, ChevronRight, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { cn } from "../lib/utils";
import type { AgentChat, AgentStore } from "./agent-store";
import type { AiProvider, AiProviderStatus, TiddlyAiApi } from "./client";
import { OptionsCard } from "./options-card";
import { parseOptionsBlock } from "./options";

export const WIKI_SYSTEM_PROMPT =
  "You are working inside a TiddlyWiki folder. Each tiddler is a .tid file in tiddlers/ " +
  "(a `$:/` title prefix is written as `$__` in the file name). Edit .tid files directly when asked to change tiddlers.";

const PROVIDERS: { id: AiProvider; label: string; cli: string }[] = [
  { id: "claude", label: "Claude", cli: "claude" },
  { id: "codex", label: "Codex", cli: "codex" },
];

/** Caches one `status()` call per provider for every pane. */
const useProviderStatus = (api: TiddlyAiApi, provider: AiProvider) => {
  const [statuses, setStatuses] = useState<Partial<Record<AiProvider, AiProviderStatus>>>({});
  useEffect(() => {
    if (statuses[provider]) return;
    let cancelled = false;
    api.status(provider).then(
      (status) => !cancelled && setStatuses((prev) => ({ ...prev, [provider]: status })),
      (error: unknown) =>
        !cancelled && setStatuses((prev) => ({ ...prev, [provider]: { available: false, version: null, error: String(error) } })),
    );
    return () => {
      cancelled = true;
    };
  }, [api, provider, statuses]);
  return statuses[provider] ?? null;
};

function ChatPane({ api, store, chat }: { api: TiddlyAiApi; store: AgentStore; chat: AgentChat }): ReactElement {
  const [draft, setDraft] = useState("");
  const status = useProviderStatus(api, chat.provider);
  const provider = PROVIDERS.find((entry) => entry.id === chat.provider) ?? PROVIDERS[0];
  const unavailable = status !== null && !status.available;

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim()) return;
    void store.send(chat.id, draft.trim());
    setDraft("");
  };

  return (
    <section
      aria-label={chat.title}
      className={cn("flex shrink-0 flex-col border-b border-border", !chat.minimized && "min-h-[260px] flex-1")}
    >
      <header className="flex shrink-0 items-center gap-1 bg-muted/40 px-1.5 text-xs">
        <Button
          aria-label={chat.minimized ? "Expand chat" : "Minimise chat"}
          className="size-6 p-0"
          onClick={() => store.setMinimized(chat.id, !chat.minimized)}
          type="button"
          variant="ghost"
        >
          {chat.minimized ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </Button>
        <span className="min-w-0 flex-1 truncate font-medium">
          {chat.title}
          {chat.running && <span className="ml-1 text-muted-foreground">· working</span>}
        </span>
        <Tabs className="shrink-0">
          {PROVIDERS.map((entry) => (
            <TabsTrigger
              active={chat.provider === entry.id}
              className="px-1.5 py-1.5"
              key={entry.id}
              onClick={() => chat.provider !== entry.id && store.setProvider(chat.id, entry.id)}
              type="button"
            >
              {entry.label}
            </TabsTrigger>
          ))}
        </Tabs>
        {chat.kind !== "orchestrator" && (
          <Button aria-label="Close chat" className="size-6 p-0" onClick={() => store.deleteChat(chat.id)} type="button" variant="ghost">
            <X className="size-3.5" />
          </Button>
        )}
      </header>
      {!chat.minimized && (
        <>
          <div className="flex shrink-0 items-center justify-between px-3 pt-1.5 text-[11px] text-muted-foreground">
            <span className="truncate">{status?.version ?? (status ? provider.label : `Checking ${provider.label}…`)}</span>
            <button className="hover:text-foreground" onClick={() => store.clear(chat.id)} type="button">
              Clear
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-2 text-[12.5px] leading-[1.5]">
            {unavailable && (
              <div className="text-muted-foreground">
                Install {provider.label} and run <code>{provider.cli}</code> once to log in. Tiddly uses your existing
                subscription.
                {status?.error && <div className="mt-1 text-destructive">{status.error}</div>}
              </div>
            )}
            {chat.messages.map((message, index) => {
              const isLast = index === chat.messages.length - 1;
              const streaming = chat.running && isLast;
              // A card is answered once the user has sent anything after it.
              const { text, questions } =
                message.role === "assistant" && !streaming ? parseOptionsBlock(message.text) : { text: message.text, questions: [] };
              return (
                <div
                  className={cn("whitespace-pre-wrap", message.role === "user" && "rounded-md bg-muted px-2 py-1.5")}
                  key={index}
                >
                  {message.tools.map((tool, toolIndex) => (
                    <div className="font-mono text-[11px] text-muted-foreground" key={toolIndex}>
                      {tool}
                    </div>
                  ))}
                  {text}
                  {questions.length > 0 && (
                    <OptionsCard
                      disabled={chat.running || !isLast}
                      onSubmit={(answer) => void store.send(chat.id, answer)}
                      questions={questions}
                    />
                  )}
                  {message.error && <div className="text-destructive">{message.error}</div>}
                  {message.role === "assistant" && streaming && !message.text && "…"}
                </div>
              );
            })}
          </div>
          <form className="flex shrink-0 gap-1 p-2" onSubmit={send}>
            <Input
              className="h-8 text-xs"
              disabled={unavailable}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Ask the agent about your wiki…"
              value={draft}
            />
            {chat.running ? (
              <Button className="px-2 py-1 text-xs" onClick={() => store.stop(chat.id)} type="button">
                Stop
              </Button>
            ) : (
              <Button className="px-2 py-1 text-xs" disabled={unavailable || !draft.trim()} type="submit">
                Send
              </Button>
            )}
          </form>
        </>
      )}
    </section>
  );
}

/**
 * Agent tab: chats stacked top to bottom. Each open chat keeps a minimum height and the
 * list scrolls; a minimised chat shrinks to its header.
 */
export function AgentPanes({ api, store }: { api: TiddlyAiApi; store: AgentStore }): ReactElement {
  const chats = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => {
    if (store.getSnapshot().length === 0) store.addChat({});
  }, [store]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-end border-b border-border px-2 py-1">
        <Button className="px-2 py-1 text-xs" onClick={() => store.addChat({})} type="button" variant="ghost">
          New chat
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {chats.map((chat) => (
          <ChatPane api={api} chat={chat} key={chat.id} store={store} />
        ))}
      </div>
    </div>
  );
}
