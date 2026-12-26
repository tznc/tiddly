import { ChevronUp, Minus, Plus, SendHorizontal, Settings2, Square, SquareKanban, Trash2, X } from "lucide-react";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type FormEvent,
  type ReactElement,
} from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { Spinner } from "../components/ui/spinner";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../components/ui/tooltip";
import { cn } from "../lib/utils";
import { useIsMobile } from "../hooks/use-mobile";
import { confirmInWiki } from "../lib/confirm";
import { onShellMessage } from "../lib/messages";
import type { AgentChat, AgentStore } from "./agent-store";
import type { AiProvider, AiProviderStatus, ByokProvider, TiddlyAiApi } from "./client";
import { OptionsCard } from "./options-card";
import { parseOptionsBlock } from "./options";

export const WIKI_SYSTEM_PROMPT =
  "You are working inside a TiddlyWiki folder. Each tiddler is a .tid file in tiddlers/ " +
  "(a `$:/` title prefix is written as `$__` in the file name). Edit .tid files directly when asked to change tiddlers.";

/** Points agents at the plugin tools for changes to Tiddly itself. */
export const PLUGIN_INSTRUCTIONS =
  "To change how Tiddly looks or works, add a panel or view, or build an app inside the wiki, write a user plugin " +
  "with the plugin_* tools: call plugin_guide first, then plugin_write, plugin_preview and plugin_request_enable. " +
  "Prefer them over editing plugin files directly.";

type ProviderEntry = { id: AiProvider; label: string; cli?: string };

/** Coding-agent CLIs: they edit files and use Tiddly's chat tools, so they also run the orchestrator. */
const CLI_PROVIDERS: ProviderEntry[] = [
  { id: "claude", label: "Claude", cli: "claude" },
  { id: "codex", label: "Codex", cli: "codex" },
];

/** Chat-only providers that need a model: Tiddly's hosted models, or the user's own API key. */
const PROVIDERS: ProviderEntry[] = [
  ...CLI_PROVIDERS,
  { id: "hosted", label: "Tiddly AI" },
  { id: "anthropic", label: "Anthropic (own key)" },
  { id: "openai", label: "OpenAI (own key)" },
  { id: "openrouter", label: "OpenRouter (own key)" },
  { id: "custom", label: "Custom endpoint (own key)" },
];

/** The chat waits for the user to answer its last reply. */
const asksUser = ({ messages }: AgentChat) => {
  const last = messages[messages.length - 1];
  return last?.role === "assistant" && !last.error && parseOptionsBlock(last.text).questions.length > 0;
};

const needsModel = (provider: AiProvider) => !CLI_PROVIDERS.some((entry) => entry.id === provider);

/** Opens the AI tab of Settings in the shell: hosted plan, prices and your own keys. */
const openAiSettings = () => window.parent.postMessage({ type: "tiddly:open-settings", tab: "ai" }, "*");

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

const DOCK_WIDTH = 300;
const WINDOW_WIDTH = 280;
/** The dock's `right-4` and the `gap-2` before each window. */
const DOCK_MARGIN = 16;
const WINDOW_GAP = 8;

const subscribeResize = (onChange: () => void) => {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
};

/** How many chat windows fit left of the dock. */
const useWindowRoom = () =>
  useSyncExternalStore(subscribeResize, () =>
    Math.max(1, Math.floor((window.innerWidth - DOCK_MARGIN - DOCK_WIDTH) / (WINDOW_WIDTH + WINDOW_GAP))),
  );

/**
 * The provider's status. An unavailable one is asked again when Settings closes (a saved key) or the window gets focus
 * (an installed CLI). A ready one is not: a CLI check starts a process on the desktop's main thread.
 */
const useProviderStatus = (api: TiddlyAiApi, provider: AiProvider) => {
  const [result, setResult] = useState<{ provider: AiProvider; status: AiProviderStatus } | null>(null);
  const [checks, setChecks] = useState(0);
  const status = result?.provider === provider ? result.status : null;
  const unavailable = status?.available === false;
  useEffect(() => {
    if (!unavailable) return;
    return onShellMessage(({ type }) => {
      if (type === "tiddly:settings-closed" || type === "tiddly:window-focused") setChecks((count) => count + 1);
    });
  }, [unavailable]);
  useEffect(() => {
    let cancelled = false;
    api.status(provider).then(
      (status) => !cancelled && setResult({ provider, status }),
      (error: unknown) =>
        !cancelled && setResult({ provider, status: { available: false, version: null, error: String(error) } }),
    );
    return () => {
      cancelled = true;
    };
  }, [api, provider, checks]);
  return status;
};

function ProviderSelect({
  value,
  onChange,
  providers = PROVIDERS,
  ...props
}: {
  value: AiProvider;
  onChange: (provider: AiProvider) => void;
  providers?: ProviderEntry[];
  "aria-label"?: string;
}) {
  return (
    <NativeSelect size="sm" {...props} onChange={(event) => onChange(event.target.value as AiProvider)} value={value}>
      {providers.map((entry) => (
        <NativeSelectOption key={entry.id} value={entry.id}>
          {entry.label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

/** Model choice for providers that need one; locked hosted models are shown but disabled. */
function ModelSelect({
  api,
  chat,
  store,
}: {
  api: TiddlyAiApi;
  chat: AgentChat;
  store: AgentStore;
}): ReactElement | null {
  const [models, setModels] = useState<{ id: string; locked: boolean; tier?: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const provider = chat.provider;
  useEffect(() => {
    if (!needsModel(provider)) return;
    let cancelled = false;
    setModels(null);
    setError(null);
    const load =
      provider === "hosted"
        ? api.hostedModels?.().then((list) => list.map(({ id, locked, tier }) => ({ id, locked, tier })))
        : api.listModels?.(provider as ByokProvider).then((ids) => ids.map((id) => ({ id, locked: false })));
    (load ?? Promise.reject(new Error("Model list is unavailable."))).then(
      (list) => !cancelled && setModels(list),
      (reason: unknown) => !cancelled && setError(reason instanceof Error ? reason.message : String(reason)),
    );
    return () => {
      cancelled = true;
    };
  }, [api, provider]);

  if (!needsModel(provider)) return null;
  if (error) return <p className="text-xs text-destructive">{error}</p>;
  if (!models) return <Spinner aria-label="Loading models" className="size-3.5 text-muted-foreground" />;
  return (
    <label className="flex items-center gap-3 py-2 text-sm">
      <span className="text-muted-foreground">Model</span>
      <NativeSelect
        size="sm"
        onChange={(event) => store.setModel(chat.id, event.target.value)}
        value={chat.model ?? ""}
      >
        <NativeSelectOption disabled value="">
          Choose a model
        </NativeSelectOption>
        {models.map((model) => (
          <NativeSelectOption disabled={model.locked} key={model.id} value={model.id}>
            {model.locked ? `${model.id} · ${model.tier === "pro" ? "Pro" : "Sync"}` : model.id}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </label>
  );
}

function ChatConfigDialog({
  api,
  chat,
  store,
  open,
  onOpenChange,
}: {
  api: TiddlyAiApi;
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
        <label className="flex items-center gap-3 py-2 text-sm">
          <span className="text-muted-foreground">Provider</span>
          <ProviderSelect onChange={(provider) => store.setProvider(chat.id, provider)} value={chat.provider} />
        </label>
        {open && <ModelSelect api={api} chat={chat} store={store} />}
      </DialogContent>
    </Dialog>
  );
}

/** A chat's status line, messages and composer; shown in a window, or inside the dock for the orchestrator. */
function ChatBody({
  api,
  store,
  chat,
  hidden = false,
}: {
  api: TiddlyAiApi;
  store: AgentStore;
  chat: AgentChat;
  /** The window has no room. It stays mounted to keep the draft. */
  hidden?: boolean;
}): ReactElement {
  const log = useRef<HTMLDivElement>(null);
  /** New content scrolls into view while the user is at the end of the messages. */
  const following = useRef(true);
  useLayoutEffect(() => {
    if (following.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [chat.messages, chat.running, chat.upgradeRequired, hidden]);
  const [draft, setDraft] = useState("");
  const status = useProviderStatus(api, chat.provider);
  const provider = PROVIDERS.find((entry) => entry.id === chat.provider) ?? PROVIDERS[0];
  const unavailable = status !== null && !status.available;
  const blocked = unavailable || (needsModel(chat.provider) && !chat.model);
  const pinned = chat.kind === "orchestrator";

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim() || blocked || chat.running) return;
    following.current = true;
    void store.send(chat.id, draft.trim());
    setDraft("");
  };

  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-1.5 text-[11px] text-muted-foreground">
        <span className="truncate">
          {needsModel(chat.provider)
            ? `${provider.label} · ${chat.model ?? "no model chosen"}`
            : (status?.version ?? (status ? provider.label : `Checking ${provider.label}…`))}
          {pinned && " · set in Agent settings"}
        </span>
        <button className="hover:text-foreground" onClick={() => store.clear(chat.id)} type="button">
          Clear
        </button>
      </div>
      <div
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-2 text-[12.5px] leading-[1.5]"
        onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => {
          following.current = scrollHeight - scrollTop - clientHeight < 40;
        }}
        ref={log}
        role="log"
      >
        {unavailable && (
          <div className="text-muted-foreground">
            {provider.cli ? (
              <>
                Install {provider.label} and run <code>{provider.cli}</code> once to log in. Tiddly uses your existing
                subscription. To use your own API key or Tiddly AI instead, choose New chat.
              </>
            ) : (
              <>
                Add your {provider.label.replace(" (own key)", "")} API key in Settings, AI tab.
                <Button className="mt-1 flex h-6 px-2 text-xs" onClick={openAiSettings} type="button">
                  Add key
                </Button>
              </>
            )}
            {status?.error && <div className="mt-1 text-destructive">{status.error}</div>}
          </div>
        )}
        {chat.upgradeRequired && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5">
            <span>This needs the Sync or Pro plan.</span>
            <Button className="h-6 px-2 text-xs" onClick={openAiSettings} type="button">
              Upgrade
            </Button>
          </div>
        )}
        {chat.messages.map((message, index) => {
          const isLast = index === chat.messages.length - 1;
          const streaming = chat.running && isLast;
          // A card is answered once the user has sent anything after it.
          const { text, questions } =
            message.role === "assistant" && !streaming
              ? parseOptionsBlock(message.text)
              : { text: message.text, questions: [] };
          const showBubble =
            message.role === "user" ||
            Boolean(text) ||
            questions.length > 0 ||
            Boolean(message.error) ||
            (streaming && message.tools.length === 0);
          return (
            <Fragment key={index}>
              {message.tools.length > 0 && (
                <ul
                  aria-label="Tool calls"
                  className="flex flex-col gap-0.5 px-1 font-mono text-[11px] text-muted-foreground"
                >
                  {message.tools.map((tool, toolIndex) => (
                    <li className="truncate before:mr-1 before:text-emerald-600 before:content-['●']" key={toolIndex}>
                      {tool}
                    </li>
                  ))}
                </ul>
              )}
              {showBubble && (
                <div
                  className={cn(
                    "w-fit max-w-[90%] whitespace-pre-wrap rounded-lg px-2.5 py-1.5",
                    message.role === "user"
                      ? "ml-auto rounded-br-sm bg-muted"
                      : "rounded-bl-sm border border-border bg-card",
                  )}
                >
                  {text}
                  {questions.length > 0 && (
                    <OptionsCard
                      disabled={chat.running || !isLast}
                      onSubmit={(answer) => {
                        following.current = true;
                        void store.send(chat.id, answer);
                      }}
                      questions={questions}
                    />
                  )}
                  {message.error && <div className="text-destructive">{message.error}</div>}
                  {message.role === "assistant" && streaming && !message.text && (
                    <Spinner aria-label="Replying" className="size-3.5 text-muted-foreground" />
                  )}
                </div>
              )}
              {message.role === "assistant" && streaming && !message.text && message.tools.length > 0 && (
                <Spinner aria-label="Replying" className="ml-1 size-3.5 text-muted-foreground" />
              )}
            </Fragment>
          );
        })}
      </div>
      <form
        className="m-2 flex shrink-0 flex-col rounded-lg border border-input bg-card transition-shadow focus-within:ring-2 focus-within:ring-ring"
        onSubmit={send}
      >
        <textarea
          className="max-h-32 min-h-[2lh] w-full resize-none border-0 bg-transparent px-2.5 pt-2 pb-0 text-xs leading-[1.5] shadow-none outline-none [field-sizing:content] placeholder:text-muted-foreground disabled:opacity-50"
          disabled={blocked}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            send(event);
          }}
          placeholder="Ask the agent about your wiki…"
          rows={1}
          value={draft}
        />
        <div className="flex items-center justify-end px-1.5 pb-1.5">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                {chat.running ? (
                  <Button
                    aria-label="Stop"
                    size="icon"
                    className="rounded-full"
                    onClick={() => store.stop(chat.id)}
                    type="button"
                  >
                    <Square />
                  </Button>
                ) : (
                  <Button
                    aria-label="Send"
                    size="icon"
                    className="rounded-full"
                    disabled={blocked || !draft.trim()}
                    type="submit"
                  >
                    <SendHorizontal />
                  </Button>
                )}
              </TooltipTrigger>
              <TooltipContent side="top">
                {chat.running ? "Stop" : "Send (Enter) · new line (Shift+Enter)"}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </form>
    </>
  );
}

function ChatWindow({
  api,
  store,
  chat,
  phone,
  hidden,
}: {
  api: TiddlyAiApi;
  store: AgentStore;
  chat: AgentChat;
  /** Full width over the dock, with no minimised state. */
  phone: boolean;
  hidden: boolean;
}): ReactElement {
  const [configuring, setConfiguring] = useState(false);
  const toggleMinimized = () => !phone && store.setMinimized(chat.id, !chat.minimized);

  return (
    <section
      aria-label={chat.title}
      className={cn(
        "pointer-events-auto flex-col overflow-hidden rounded-t-lg border border-b-0 border-border bg-background shadow-lg",
        phone ? "fixed inset-x-0 bottom-0" : "w-[280px]",
        !chat.minimized && "h-[440px] max-h-[calc(100vh-4rem)]",
        hidden ? "hidden" : "flex",
      )}
      hidden={hidden}
    >
      <header
        className="flex min-h-9 shrink-0 cursor-grab items-center gap-1 border-b border-border bg-muted/40 px-1.5 text-xs"
        {...reorderProps(store, chat)}
      >
        <button
          className="flex min-w-0 flex-1 items-center gap-1 self-stretch text-left"
          onClick={toggleMinimized}
          type="button"
        >
          <span className="truncate font-medium">{chat.title}</span>
          {chat.running && <Spinner aria-label="Working" className="size-3 shrink-0 text-muted-foreground" />}
        </button>
        <Button
          aria-label="Configure"
          size="icon"
          onClick={() => setConfiguring(true)}
          title="Configure"
          type="button"
          variant="ghost"
        >
          <Settings2 />
        </Button>
        <ChatConfigDialog api={api} chat={chat} onOpenChange={setConfiguring} open={configuring} store={store} />
        {!phone && (
          <Button
            aria-label={chat.minimized ? "Expand chat" : "Minimise chat"}
            size="icon"
            onClick={toggleMinimized}
            type="button"
            variant="ghost"
          >
            {chat.minimized ? <ChevronUp /> : <Minus />}
          </Button>
        )}
        <Button
          aria-label="Close chat"
          size="icon"
          onClick={() => store.setOpen(chat.id, false)}
          type="button"
          variant="ghost"
        >
          <X />
        </Button>
      </header>
      {!chat.minimized && <ChatBody api={api} chat={chat} hidden={hidden} store={store} />}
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
  needsInput = [],
  onOpenNote,
  onOpenBoard,
  onOrchestratorProvider,
}: {
  api: TiddlyAiApi;
  store: AgentStore;
  /** Tasks that wait for the user. The dock lists them because the board can be off. */
  needsInput?: { title: string; chatId: string }[];
  onOpenNote?: (title: string) => void;
  /** Opens the agents' board. Without it the dock has no board button. */
  onOpenBoard?: () => void;
  /** Saves the orchestrator's provider; the store's orchestrator follows once it is saved. */
  onOrchestratorProvider: (provider: AiProvider) => void;
}): ReactElement {
  const chats = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [expanded, setExpanded] = useState(false);
  const isMobile = useIsMobile();
  const working = chats.filter((chat) => chat.running).length;
  const orchestrator = chats.find((chat) => chat.kind === "orchestrator");
  const orchestratorProvider = orchestrator?.provider;
  const others = chats.filter((chat) => chat.kind !== "orchestrator");
  const room = useWindowRoom();
  // A phone has no minimised windows: they would cover the dock's bar.
  const windows = others.filter((chat) => chat.open && !(isMobile && chat.minimized));
  const shown = new Set([...windows].sort((a, b) => b.openedAt - a.openedAt).slice(0, isMobile ? 1 : room));

  // On a phone a chat window covers the orchestrator.
  const onScreen = (chat: AgentChat) =>
    chat.kind === "orchestrator" ? expanded && !(isMobile && shown.size > 0) : shown.has(chat) && !chat.minimized;
  useEffect(() => {
    chats.filter(onScreen).forEach((chat) => store.markRead(chat.id));
  });
  // A task card that waits is already counted by `needsInput`.
  const unseen = chats.filter(
    (chat) =>
      chat.unread &&
      !onScreen(chat) &&
      !needsInput.some((task) => chat.kind === "task" && task.chatId === chat.id && task.title === chat.title),
  );
  const asking = unseen.filter(asksUser).length;
  const inputs = needsInput.length + asking;
  const replies = unseen.length - asking;

  const deleteChat = async ({ id, title }: AgentChat) => {
    const confirmed = await confirmInWiki({
      title: `Delete “${title}”?`,
      text: "You cannot get this chat and its messages back.",
      action: "Delete chat",
    });
    if (confirmed) store.deleteChat(id);
  };

  // Chats end with the page and ids start again, so the title has to match too.
  const openTask = ({ title, chatId }: { title: string; chatId: string }) => {
    if (others.some((chat) => chat.id === chatId && chat.kind === "task" && chat.title === title)) {
      store.setOpen(chatId, true);
      return;
    }
    // On a phone the open dock would cover the note.
    if (isMobile) setExpanded(false);
    onOpenNote?.(title);
  };

  return (
    <div className="tiddly-agent-dock pointer-events-none fixed bottom-0 right-4 z-40 flex flex-row-reverse items-end gap-2">
      <div className="pointer-events-auto flex max-h-[calc(100vh-4rem)] w-[300px] flex-col overflow-hidden rounded-t-lg border border-b-0 border-border bg-background shadow-lg">
        <div className="flex min-h-9 shrink-0 items-center gap-1 pr-1.5">
          <button
            aria-expanded={expanded}
            className="flex flex-1 items-center gap-2 self-stretch pl-3 text-left text-xs font-medium"
            onClick={() => setExpanded(!expanded)}
            type="button"
          >
            <span className="flex-1">AI Agents</span>
            {/* One badge: the bar has no room for two beside the spinner. */}
            {(inputs > 0 || replies > 0) && (
              <Badge className="bg-primary/10">
                {inputs > 0
                  ? `${inputs} ${inputs === 1 ? "needs" : "need"} input`
                  : `${replies} new ${replies === 1 ? "reply" : "replies"}`}
              </Badge>
            )}
            {working > 0 && (
              <Badge className="gap-1">
                <Spinner aria-label="Working" className="size-3" />
                {working}
              </Badge>
            )}
          </button>
          {expanded && (
            // A popover, so that the gear stays under the pointer: the dock grows upwards.
            <Popover>
              <PopoverTrigger asChild>
                <Button aria-label="Agent settings" size="icon" type="button" variant="ghost">
                  <Settings2 />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 px-3 py-2 text-xs" side="top">
                <label className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Orchestrator provider</span>
                  <ProviderSelect
                    providers={CLI_PROVIDERS}
                    aria-label="Orchestrator provider"
                    onChange={(provider) => provider !== orchestratorProvider && onOrchestratorProvider(provider)}
                    value={orchestratorProvider ?? "claude"}
                  />
                </label>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Switching starts a new session; the transcript stays.
                </p>
                <Button
                  className="mt-2 h-7 w-full justify-center border border-border text-xs"
                  onClick={openAiSettings}
                  type="button"
                  variant="ghost"
                >
                  AI providers…
                </Button>
              </PopoverContent>
            </Popover>
          )}
          {onOpenBoard && (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label="Agent board"
                    size="icon"
                    onClick={() => {
                      // On a phone the open dock would cover the board.
                      if (isMobile) setExpanded(false);
                      onOpenBoard();
                    }}
                    type="button"
                    variant="ghost"
                  >
                    <SquareKanban />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">Open agent board</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
          <Button
            aria-label={expanded ? "Minimise agents" : "Expand agents"}
            size="icon"
            onClick={() => setExpanded(!expanded)}
            type="button"
            variant="ghost"
          >
            {expanded ? <Minus /> : <ChevronUp />}
          </Button>
        </div>
        {expanded && (
          <>
            {needsInput.length > 0 && (
              <div className="shrink-0 border-t border-border py-1 text-xs">
                <p className="px-3 py-1 text-[11px] text-muted-foreground">Needs your input</p>
                <ul aria-label="Needs your input" className="max-h-32 overflow-y-auto">
                  {needsInput.map((task) => (
                    <li className="px-1.5 hover:bg-muted/60" key={task.title}>
                      <button
                        className="w-full truncate py-1.5 pl-1.5 text-left font-medium"
                        onClick={() => openTask(task)}
                        type="button"
                      >
                        {task.title}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="shrink-0 border-t border-border px-1.5 pt-1">
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button className="h-7 w-full justify-start px-1.5 text-xs" type="button" variant="ghost">
                    <Plus aria-hidden />
                    New chat
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {PROVIDERS.map(({ id, label }) => (
                    <DropdownMenuItem className="text-xs" key={id} onSelect={() => store.addChat({ provider: id })}>
                      {label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <ul aria-label="Agent chats" className="max-h-40 shrink-0 overflow-y-auto py-1 text-xs empty:hidden">
              {others.map((chat) => (
                <li
                  className="group flex items-center gap-1 px-1.5 hover:bg-muted/60"
                  key={chat.id}
                  {...reorderProps(store, chat)}
                >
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
                    size="icon"
                    className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
                    onClick={() => void deleteChat(chat)}
                    type="button"
                    variant="ghost"
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
            {orchestrator && (
              <div
                aria-label="Orchestrator"
                className="flex h-[400px] min-h-0 flex-col border-t border-border"
                role="group"
              >
                <div className="flex shrink-0 items-center gap-1.5 px-3 pt-2 text-xs font-medium">
                  Orchestrator
                  {orchestrator.running && <Spinner aria-label="Working" className="size-3 text-muted-foreground" />}
                </div>
                <ChatBody api={api} chat={orchestrator} store={store} />
              </div>
            )}
          </>
        )}
      </div>
      {windows.map((chat) => (
        <ChatWindow api={api} chat={chat} hidden={!shown.has(chat)} key={chat.id} phone={isMobile} store={store} />
      ))}
    </div>
  );
}
