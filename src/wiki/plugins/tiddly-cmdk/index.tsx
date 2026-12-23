import { useEffect, useMemo, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Command } from "cmdk";
import { Search } from "lucide-react";
import { findExistingUntitledTitle, getUntitledNoteTitle } from "./quick-capture";
import { buildSearchEntries } from "./search-entries";
import { toPlainSnippet } from "./snippet";
import { listPaletteCommands, type PaletteCommand } from "./commands";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import type { TwRequire } from "../lib/tw-widget";
import { NAME_NOTE_TITLE } from "../shared-utils";

declare const $tw: {
  browser: boolean;
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    addTiddler(tiddler: unknown): void;
  };
  utils: {
    formatDateString(date: Date, template: string): string;
  };
};

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

type SemanticSearchResult = {
  title: string;
  score: number;
  snippet: string;
  matchKinds: string[];
};

function parseTags(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((tag) => String(tag));
  if (typeof value === "string") return value.trim() ? value.trim().split(/\s+/) : [];
  return [];
}

interface PaletteProps {
  navigate: (title: string) => void;
  createNewNote: () => void;
  createNewJournal: () => void;
}

function Palette({ navigate, createNewNote, createNewJournal }: PaletteProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [semanticResults, setSemanticResults] = useState<SemanticSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [semanticFailed, setSemanticFailed] = useState(false);
  const entries = useMemo(() => buildSearchEntries($tw.wiki), [open]);

  // Registered commands act on the tiddler at the top of the story (as the Inspector shows).
  const target = useMemo(() => {
    const top = $tw.wiki.filterTiddlers("[list[$:/StoryList]]")[0] ?? "";
    return top && !top.startsWith("$:/") ? top : "";
  }, [open]);
  const [pending, setPending] = useState<PaletteCommand | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((state) => !state);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") {
        event.preventDefault();
        createNewNote();
        return;
      }
      if (event.key === "Escape" && open) {
        setOpen(false);
      }
    };

    const onOpen = () => setOpen(true);
    const onNewNote = () => createNewNote();
    window.addEventListener("keydown", onKey);
    window.addEventListener("tiddly-ui-cmdk-open", onOpen as EventListener);
    window.addEventListener("tiddly-ui-new-note", onNewNote as EventListener);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("tiddly-ui-cmdk-open", onOpen as EventListener);
      window.removeEventListener("tiddly-ui-new-note", onNewNote as EventListener);
    };
  }, [open, createNewNote]);

  useEffect(() => {
    if (!open || pending) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setSemanticResults([]);
      setSearching(false);
      setSemanticFailed(false);
      return;
    }

    const bridge = (
      window as Window & {
        __TW_TAURI_BRIDGE__?: {
          semantic_search?: (
            query: string,
            limit?: number,
            debug?: boolean,
          ) => Promise<{ results: SemanticSearchResult[] }>;
        };
      }
    ).__TW_TAURI_BRIDGE__;
    if (!bridge?.semantic_search) {
      setSemanticFailed(true);
      setSemanticResults([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    bridge
      .semantic_search(trimmed, 25, false)
      .then((response: { results: SemanticSearchResult[] }) => {
        if (cancelled) return;
        setSemanticResults(response.results ?? []);
        setSemanticFailed(false);
      })
      .catch(() => {
        if (cancelled) return;
        setSemanticFailed(true);
        setSemanticResults([]);
      })
      .finally(() => {
        if (cancelled) return;
        setSearching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, query, pending]);

  const lowered = query.trim().toLowerCase();
  const lexicalResults = lowered
    ? entries.filter((entry) => {
        return entry.title.toLowerCase().includes(lowered) || entry.text.toLowerCase().includes(lowered);
      })
    : entries;

  const visibleSemantic = semanticResults.slice(0, 25);
  const visibleLexical = lexicalResults.slice(0, 25);
  const matches = (label: string) => label.toLowerCase().includes(lowered);
  const commands = listPaletteCommands($tw as unknown as Record<string, unknown>).filter(
    (command) => !command.disabled && matches(command.label),
  );
  const tiddlerCommands = target ? commands.filter((command) => command.scope !== "app") : [];
  const appCommands = commands.filter((command) => command.scope === "app");
  const pendingOptions = pending?.options?.(target, query) ?? [];

  const closeAndReset = () => {
    setOpen(false);
    setQuery("");
    setPending(null);
    setSemanticResults([]);
    setSearching(false);
    setSemanticFailed(false);
  };

  const groupCls =
    "[&_[cmdk-group-heading]]:flex [&_[cmdk-group-heading]]:h-6 [&_[cmdk-group-heading]]:items-center" +
    " [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:text-[10.5px] [&_[cmdk-group-heading]]:font-semibold" +
    " [&_[cmdk-group-heading]]:tracking-[0.06em] [&_[cmdk-group-heading]]:uppercase" +
    " [&_[cmdk-group-heading]]:text-muted-foreground/75 [&_[cmdk-group-heading]]:select-none";

  const itemCls =
    "cmdk-item flex items-center gap-2 h-8 px-2 rounded-md text-[13px] text-foreground/85 cursor-pointer" +
    " select-none outline-none data-[selected=true]:bg-foreground/[0.06] data-[selected=true]:text-foreground";

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setQuery("");
          setPending(null);
        }
      }}
    >
      <DialogContent className="p-0 outline-none" onPointerDownOutside={closeAndReset}>
        <DialogTitle className="sr-only">Command Menu</DialogTitle>
        <DialogDescription className="sr-only">Search notes and run quick actions.</DialogDescription>
        <Command shouldFilter={false} className="flex flex-col overflow-hidden">
          <div className="flex items-center gap-[9px] px-3.5 h-[46px] border-b border-border shrink-0">
            <Search className="size-[15px] text-muted-foreground shrink-0" />
            <Command.Input
              className="flex-1 bg-transparent border-0 outline-none text-[13.5px] text-foreground placeholder:text-muted-foreground p-0 font-[inherit]"
              value={query}
              onValueChange={setQuery}
              placeholder={pending ? (pending.placeholder ?? pending.label) : "Search, jump, or run a command…"}
            />
          </div>
          <Command.List className="flex-1 overflow-y-auto p-1.5 [scrollbar-width:thin]">
            {pending ? (
              <Command.Group heading={`${pending.label.replace(/…$/, "")}: ${target}`} className={groupCls}>
                {pendingOptions.map((option) => (
                  <Command.Item
                    key={option.label}
                    className={itemCls}
                    value={option.label}
                    onSelect={() => {
                      pending.run(target, option.value);
                      closeAndReset();
                    }}
                  >
                    <span className="lbl flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{option.label}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : (
              <>
                {tiddlerCommands.length > 0 && (
                  <Command.Group heading={`This tiddler: ${target}`} className={groupCls}>
                    {tiddlerCommands.map((command) => (
                      <Command.Item
                        key={command.id}
                        className={itemCls}
                        value={command.id}
                        onSelect={() => {
                          if (command.options) {
                            setPending(command);
                            setQuery("");
                            return;
                          }
                          command.run(target);
                          closeAndReset();
                        }}
                      >
                        <span className="lbl flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                          {command.label}
                        </span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                )}
                {appCommands.length > 0 && (
                  <Command.Group heading="View" className={groupCls}>
                    {appCommands.map((command) => (
                      <Command.Item
                        key={command.id}
                        className={itemCls}
                        value={command.id}
                        onSelect={() => {
                          command.run(target);
                          closeAndReset();
                        }}
                      >
                        <span className="lbl flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                          {command.label}
                        </span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                )}
                {(matches("New note") || matches("New journal")) && (
                  <Command.Group heading="Actions" className={groupCls}>
                    {matches("New note") && (
                      <Command.Item
                        className={itemCls}
                        onSelect={() => {
                          createNewNote();
                          closeAndReset();
                        }}
                      >
                        <span className="lbl flex-1 overflow-hidden text-ellipsis whitespace-nowrap">New note</span>
                      </Command.Item>
                    )}
                    {matches("New journal") && (
                      <Command.Item
                        className={itemCls}
                        onSelect={() => {
                          createNewJournal();
                          closeAndReset();
                        }}
                      >
                        <span className="lbl flex-1 overflow-hidden text-ellipsis whitespace-nowrap">New journal</span>
                      </Command.Item>
                    )}
                  </Command.Group>
                )}
                <Command.Group heading="Notes" className={groupCls}>
                  {visibleSemantic.length > 0
                    ? visibleSemantic.map((entry) => (
                        <Command.Item
                          key={entry.title}
                          className={itemCls}
                          value={`${entry.title} ${toPlainSnippet(entry.snippet)}`}
                          onSelect={() => {
                            navigate(entry.title);
                            closeAndReset();
                          }}
                        >
                          <span className="flex items-center gap-2 flex-1 min-w-0">
                            <span className="lbl flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                              {entry.title}
                            </span>
                            {entry.matchKinds?.length ? (
                              <span className="flex gap-1 shrink-0" aria-label="Match kinds">
                                {entry.matchKinds.slice(0, 3).map((kind) => (
                                  <span
                                    key={`${entry.title}-${kind}`}
                                    className="inline-flex items-center h-4 px-[5px] rounded-[3px] text-[10px] font-medium bg-primary/[0.14] text-primary"
                                  >
                                    {kind}
                                  </span>
                                ))}
                              </span>
                            ) : null}
                          </span>
                          {entry.snippet ? (
                            <span className="text-[11.5px] text-muted-foreground overflow-hidden text-ellipsis whitespace-nowrap max-w-[200px]">
                              {toPlainSnippet(entry.snippet)}
                            </span>
                          ) : null}
                        </Command.Item>
                      ))
                    : visibleLexical.map((entry) => (
                        <Command.Item
                          key={entry.title}
                          className={itemCls}
                          value={`${entry.title} ${entry.text}`}
                          onSelect={() => {
                            navigate(entry.title);
                            closeAndReset();
                          }}
                        >
                          <span className="lbl flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                            {entry.title}
                          </span>
                        </Command.Item>
                      ))}
                </Command.Group>
              </>
            )}
            {!pending && searching && (
              <div className="py-2.5 px-2 text-[12.5px] text-muted-foreground text-center">
                Searching related notes…
              </div>
            )}
            {!pending && !searching && semanticFailed && query.trim() && (
              <div className="py-2.5 px-2 text-[12.5px] text-muted-foreground text-center">
                Semantic search unavailable, showing lexical matches.
              </div>
            )}
            <Command.Empty className="py-2.5 px-2 text-[12.5px] text-muted-foreground text-center">
              No results found.
            </Command.Empty>
          </Command.List>
          <div className="flex items-center gap-3 px-3.5 h-9 border-t border-border shrink-0">
            <span className="inline-flex items-center gap-[5px] text-[11px] text-muted-foreground/80">
              <span className="inline-flex items-center h-[18px] px-[5px] rounded bg-secondary border border-border text-[10.5px] text-muted-foreground/90 font-medium">
                ↵
              </span>
              open
            </span>
            <span className="inline-flex items-center gap-[5px] text-[11px] text-muted-foreground/80">
              <span className="inline-flex items-center h-[18px] px-[5px] rounded bg-secondary border border-border text-[10.5px] text-muted-foreground/90 font-medium">
                esc
              </span>
              close
            </span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

class CmdkWidget extends BaseWidget {
  private root: Root | null = null;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.root.render(
      <Palette navigate={this.navigate} createNewNote={this.createNewNote} createNewJournal={this.createNewJournal} />,
    );
  }

  refresh(_changedTiddlers: Record<string, boolean>): boolean {
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = null;
  }

  private navigate = (title: string): void => {
    this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
  };

  // Tiddlers are edited directly in view mode (no draft/edit-mode split), so creating a
  // note is just: ensure the tiddler exists, then navigate to it.
  private createNewNote = (): void => {
    const untitledTitle = getUntitledNoteTitle();
    if (!findExistingUntitledTitle($tw.wiki, untitledTitle)) {
      $tw.wiki.addTiddler(new $tw.Tiddler({ title: untitledTitle, text: "", type: "text/vnd.tiddlywiki" }));
    }
    $tw.wiki.addTiddler(new $tw.Tiddler({ title: NAME_NOTE_TITLE, text: untitledTitle }));
    this.navigate(untitledTitle);
  };

  private createNewJournal = (): void => {
    const titleTemplate = $tw.wiki.getTiddlerText("$:/config/NewJournal/Title", "YYYY-0MM-0DD");
    const title = $tw.utils.formatDateString(new Date(), titleTemplate);
    if ($tw.wiki.getTiddler(title)) {
      this.navigate(title);
      return;
    }
    const configuredText = $tw.wiki.getTiddlerText("$:/config/NewJournal/Text", "");
    const text = configuredText || title;
    const configTagsTiddler = $tw.wiki.getTiddler("$:/config/NewJournal/Tags");
    const tagList = [
      ...parseTags($tw.wiki.getTiddlerText("$:/config/NewJournal/Tags", "")),
      ...parseTags(configTagsTiddler?.fields?.tags),
    ].join(" ");

    $tw.wiki.addTiddler(new $tw.Tiddler({ title, text, tags: tagList.trim(), type: "text/vnd.tiddlywiki" }));
    this.navigate(title);
  };
}

if ($tw.browser) {
  exports["tiddly-cmdk"] = CmdkWidget;
}
