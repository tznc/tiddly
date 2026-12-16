import { ChevronUp, Minus, SendHorizontal, Settings2, Square, Trash2, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type DragEvent, type FormEvent, type ReactElement } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { Spinner } from "../components/ui/spinner";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../components/ui/tooltip";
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

const CHAT_MIME = "text/x-tiddly-chat";

/** Drag props that let a chat be dropped onto another chat's place. The orchestrator stays put. */
const reorderProps = (store: AgentStore, chat: AgentChat) =>
  chat.kind === "orchestrator"
    ? {}
    : {
        draggable: true,
        onDragStart: (event: DragEvent) => {
          event.dataTransfer.setData(CHAT_MIME, chat.id);
          event.dataTransfer.effectAllowed = "move";
        },
        onDragOver: (event: DragEvent) => event.preventDefault(),
        onDrop: (event: DragEvent) => {
          const dragged = event.dataTransfer.getData(CHAT_MIME);
          if (!dragged) return;
          event.preventDefault();
          store.moveChat(dragged, chat.id);
        },
      };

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

function ChatConfigDialog({
  chat,
  store,
  open,
  onOpenChange,
}: {
  chat: AgentChat;
  store: AgentStore;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): ReactElement {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Configure {chat.title}</DialogTitle>
          <DialogDescription>Switching the provider starts a new session; the transcript stays.</DialogDescription>
        </DialogHeader>
        <div aria-label="Chat provider" className="flex items-center gap-3 py-2 text-sm" role="group">
          <span className="text-muted-foreground">Provider</span>
          <Tabs>
            {PROVIDERS.map((entry) => (
              <TabsTrigger
                active={chat.provider === entry.id}
                aria-pressed={chat.provider === entry.id}
                key={entry.id}
                onClick={() => {
                  if (chat.provider !== entry.id) store.setProvider(chat.id, entry.id);
                  onOpenChange(false);
                }}
                type="button"
              >
                {entry.label}
              </TabsTrigger>
            ))}
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A chat's status line, messages and composer; shown in a window, or inside the dock for the orchestrator. */
function ChatBody({ api, store, chat }: { api: TiddlyAiApi; store: AgentStore; chat: AgentChat }): ReactElement {
  const [draft, setDraft] = useState("");
  const status = useProviderStatus(api, chat.provider);
  const provider = PROVIDERS.find((entry) => entry.id === chat.provider) ?? PROVIDERS[0];
  const unavailable = status !== null && !status.available;
  const pinned = chat.kind === "orchestrator";

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim() || unavailable || chat.running) return;
    void store.send(chat.id, draft.trim());
    setDraft("");
  };

  return (
    <>
      <div className="flex shrink-0 items-center justify-between px-3 pt-1.5 text-[11px] text-muted-foreground">
        <span className="truncate">
          {status?.version ?? (status ? provider.label : `Checking ${provider.label}…`)}
          {pinned && " · set in Agent settings"}
        </span>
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
              className={cn(
                "w-fit max-w-[90%] whitespace-pre-wrap rounded-lg px-2.5 py-1.5",
                message.role === "user" ? "ml-auto rounded-br-sm bg-muted" : "rounded-bl-sm border border-border bg-card",
              )}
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
              {message.role === "assistant" && streaming && !message.text && <Spinner aria-label="Replying" className="size-3.5 text-muted-foreground" />}
            </div>
          );
        })}
      </div>
      <form className="flex shrink-0 items-end gap-1 p-2" onSubmit={send}>
        <textarea
          className="max-h-32 min-h-8 flex-1 resize-none rounded-md border border-input bg-transparent px-2.5 py-1.5 text-xs [field-sizing:content] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          disabled={unavailable}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            send(event);
          }}
          placeholder="Ask the agent about your wiki…"
          rows={1}
          value={draft}
        />
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              {chat.running ? (
                <Button aria-label="Stop" className="size-8 justify-center p-0" onClick={() => store.stop(chat.id)} type="button">
                  <Square className="size-3.5" />
                </Button>
              ) : (
                <Button aria-label="Send" className="size-8 justify-center p-0" disabled={unavailable || !draft.trim()} type="submit">
                  <SendHorizontal className="size-3.5" />
                </Button>
              )}
            </TooltipTrigger>
            <TooltipContent side="top">{chat.running ? "Stop" : "Send (Enter) · new line (Shift+Enter)"}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </form>
    </>
  );
}

function ChatWindow({ api, store, chat }: { api: TiddlyAiApi; store: AgentStore; chat: AgentChat }): ReactElement {
  const [configuring, setConfiguring] = useState(false);

  return (
    <section
      aria-label={chat.title}
      className={cn(
        "pointer-events-auto flex w-[280px] flex-col overflow-hidden rounded-t-lg border border-b-0 border-border bg-background shadow-lg",
        !chat.minimized && "h-[440px] max-h-[calc(100vh-4rem)]",
      )}
    >
      <header
        className="flex h-9 shrink-0 cursor-grab items-center gap-1 border-b border-border bg-muted/40 px-1.5 text-xs"
        {...reorderProps(store, chat)}
      >
        <button
          className="flex min-w-0 flex-1 items-center gap-1 self-stretch text-left"
          onClick={() => store.setMinimized(chat.id, !chat.minimized)}
          type="button"
        >
          <span className="truncate font-medium">{chat.title}</span>
          {chat.running && <Spinner aria-label="Working" className="size-3 shrink-0 text-muted-foreground" />}
        </button>
        <Button aria-label="Configure" className="size-6 justify-center p-0" onClick={() => setConfiguring(true)} title="Configure" type="button" variant="ghost">
          <Settings2 className="size-3.5" />
        </Button>
        <ChatConfigDialog chat={chat} onOpenChange={setConfiguring} open={configuring} store={store} />
        <Button
          aria-label={chat.minimized ? "Expand chat" : "Minimise chat"}
          className="size-6 justify-center p-0"
          onClick={() => store.setMinimized(chat.id, !chat.minimized)}
          type="button"
          variant="ghost"
        >
          {chat.minimized ? <ChevronUp className="size-3.5" /> : <Minus className="size-3.5" />}
        </Button>
        <Button aria-label="Close chat" className="size-6 justify-center p-0" onClick={() => store.setOpen(chat.id, false)} type="button" variant="ghost">
          <X className="size-3.5" />
        </Button>
      </header>
      {!chat.minimized && <ChatBody api={api} chat={chat} store={store} />}
    </section>
  );
}

/**
 * Chat dock fixed to the bottom right of the window: a bar that expands to list every
 * agent chat, with open chats as windows to its left. The orchestrator is pinned first
 * and cannot be deleted; closing a window keeps the chat in the list.
 */
export function AgentDock({
  api,
  store,
  onOrchestratorProvider,
}: {
  api: TiddlyAiApi;
  store: AgentStore;
  /** Saves the orchestrator's provider; the store's orchestrator follows once it is saved. */
  onOrchestratorProvider: (provider: AiProvider) => void;
}): ReactElement {
  const chats = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [expanded, setExpanded] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const working = chats.filter((chat) => chat.running).length;
  const orchestrator = chats.find((chat) => chat.kind === "orchestrator");
  const orchestratorProvider = orchestrator?.provider;
  const others = chats.filter((chat) => chat.kind !== "orchestrator");
  const [newChatText, setNewChatText] = useState("");
  const startChat = (event: FormEvent) => {
    event.preventDefault();
    const id = store.addChat({});
    if (newChatText.trim()) void store.send(id, newChatText.trim());
    setNewChatText("");
  };

  return (
    <div className="pointer-events-none fixed bottom-0 right-4 z-40 flex flex-row-reverse items-end gap-2">
      <div className="pointer-events-auto flex max-h-[calc(100vh-4rem)] w-[300px] flex-col overflow-hidden rounded-t-lg border border-b-0 border-border bg-background shadow-lg">
        <div className="flex h-9 shrink-0 items-center gap-1 pr-1.5">
          <button
            aria-expanded={expanded}
            className="flex flex-1 items-center gap-2 self-stretch pl-3 text-left text-xs font-medium"
            onClick={() => setExpanded(!expanded)}
            type="button"
          >
            <span className="flex-1">Agents</span>
            {working > 0 && (
              <Badge className="gap-1">
                <Spinner aria-label="Working" className="size-3" />
                {working}
              </Badge>
            )}
            {!expanded && <ChevronUp className="size-3.5" />}
          </button>
          {expanded && (
            <>
              <Button
                aria-label="Agent settings"
                aria-pressed={showSettings}
                className="size-6 justify-center p-0"
                onClick={() => setShowSettings(!showSettings)}
                type="button"
                variant="ghost"
              >
                <Settings2 className="size-3.5" />
              </Button>
              <Button aria-label="Minimise agents" className="size-6 justify-center p-0" onClick={() => setExpanded(false)} type="button" variant="ghost">
                <Minus className="size-3.5" />
              </Button>
            </>
          )}
        </div>
        {expanded && (
          <>
            {showSettings && (
              <div aria-label="Orchestrator provider" className="border-t border-border px-3 py-2 text-xs" role="group">
                <div className="mb-1 text-muted-foreground">Orchestrator provider</div>
                <Tabs>
                  {PROVIDERS.map((entry) => (
                    <TabsTrigger
                      active={orchestratorProvider === entry.id}
                      aria-pressed={orchestratorProvider === entry.id}
                      className="px-1.5 py-1"
                      key={entry.id}
                      onClick={() => orchestratorProvider !== entry.id && onOrchestratorProvider(entry.id)}
                      type="button"
                    >
                      {entry.label}
                    </TabsTrigger>
                  ))}
                </Tabs>
                <p className="mt-1 text-[11px] text-muted-foreground">Switching starts a new session; the transcript stays.</p>
              </div>
            )}
            <ul aria-label="Agent chats" className="max-h-40 shrink-0 overflow-y-auto border-t border-border py-1 text-xs empty:hidden">
              {others.map((chat) => (
                <li className="group flex items-center gap-1 px-1.5 hover:bg-muted/60" key={chat.id} {...reorderProps(store, chat)}>
                  <button
                    className={cn("min-w-0 flex-1 truncate py-1.5 pl-1.5 text-left", chat.open && "font-medium")}
                    onClick={() => store.setOpen(chat.id, true)}
                    type="button"
                  >
                    {chat.title}
                  </button>
                  {chat.running && <Spinner aria-label="Working" className="size-3 shrink-0 text-muted-foreground" />}
                  <Button
                    aria-label={`Delete ${chat.title}`}
                    className="size-6 shrink-0 justify-center p-0 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                    onClick={() => store.deleteChat(chat.id)}
                    type="button"
                    variant="ghost"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
            {orchestrator && (
              <>
                <div className="flex shrink-0 border-t border-border px-1.5" role="tablist">
                  <TabsTrigger active aria-controls="agent-dock-orchestrator" aria-selected id="agent-dock-orchestrator-tab" role="tab" type="button">
                    Orchestrator
                    {orchestrator.running && <Spinner aria-label="Working" className="size-3 text-muted-foreground" />}
                  </TabsTrigger>
                </div>
                <div
                  aria-label="Orchestrator"
                  className="flex h-[360px] min-h-0 flex-col border-t border-border"
                  id="agent-dock-orchestrator"
                  role="tabpanel"
                >
                  <ChatBody api={api} chat={orchestrator} store={store} />
                </div>
              </>
            )}
            <form className="shrink-0 border-t border-border p-1.5" onSubmit={startChat}>
              <Input
                aria-label="New chat"
                className="h-8 text-xs"
                onChange={(event) => setNewChatText(event.target.value)}
                placeholder="New chat… type and press Enter"
                value={newChatText}
              />
            </form>
          </>
        )}
      </div>
      {others
        .filter((chat) => chat.open)
        .map((chat) => (
          <ChatWindow api={api} chat={chat} key={chat.id} store={store} />
        ))}
    </div>
  );
}
