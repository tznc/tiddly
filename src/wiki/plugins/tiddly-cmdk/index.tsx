import { useEffect, useMemo, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Command } from "cmdk";
import { Search } from "lucide-react";
import { findExistingUntitledTitle, getUntitledNoteTitle } from "./quick-capture";
import { toPlainSnippet } from "./snippet";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";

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

declare const require: (path: string) => any;
declare const exports: Record<string, unknown>;
const BaseWidget: any = require("$:/core/modules/widgets/widget.js").widget;

type SearchEntry = {
  title: string;
  text: string;
};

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

function buildSearchEntries(): SearchEntry[] {
  const titles = $tw.wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]");
  return titles.map((title) => {
    const text = String($tw.wiki.getTiddler(title)?.fields?.text ?? "");
    return { title, text };
  });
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
  const entries = useMemo(buildSearchEntries, [open]);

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
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setSemanticResults([]);
      setSearching(false);
      setSemanticFailed(false);
      return;
    }

    const bridge = (window as Window & {
      __TW_TAURI_BRIDGE__?: {
        semantic_search?: (
          query: string,
          limit?: number,
          debug?: boolean,
        ) => Promise<{ results: SemanticSearchResult[] }>;
      };
    }).__TW_TAURI_BRIDGE__;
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
  }, [open, query]);

  const lowered = query.trim().toLowerCase();
  const lexicalResults = lowered
    ? entries.filter((entry) => {
        return (
          entry.title.toLowerCase().includes(lowered) || entry.text.toLowerCase().includes(lowered)
        );
      })
    : entries;

  const visibleSemantic = semanticResults.slice(0, 25);
  const visibleLexical = lexicalResults.slice(0, 25);
  const closeAndReset = () => {
    setOpen(false);
    setQuery("");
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
    "flex items-center gap-2 h-8 px-2 rounded-md text-[13px] text-foreground/85 cursor-pointer" +
    " select-none outline-none data-[selected=true]:bg-foreground/[0.06] data-[selected=true]:text-foreground";

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setQuery("");
      }}
    >
      <DialogContent className="p-0 outline-none" onPointerDownOutside={closeAndReset}>
        <DialogTitle className="sr-only">Command Menu</DialogTitle>
        <DialogDescription className="sr-only">
          Search notes and run quick actions.
        </DialogDescription>
        <Command shouldFilter={false} className="flex flex-col overflow-hidden">
          <div className="flex items-center gap-[9px] px-3.5 h-[46px] border-b border-border shrink-0">
            <Search className="size-[15px] text-muted-foreground shrink-0" />
            <Command.Input
              className="flex-1 bg-transparent border-0 outline-none text-[13.5px] text-foreground placeholder:text-muted-foreground p-0 font-[inherit]"
              value={query}
              onValueChange={setQuery}
              placeholder="Search, jump, or run a command…"
            />
          </div>
          <Command.List className="flex-1 overflow-y-auto p-1.5 [scrollbar-width:thin]">
            <Command.Group heading="Actions" className={groupCls}>
              <Command.Item
                className={itemCls}
                onSelect={() => {
                  createNewNote();
                  closeAndReset();
                }}
              >
                <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap">New note</span>
              </Command.Item>
              <Command.Item
                className={itemCls}
                onSelect={() => {
                  createNewJournal();
                  closeAndReset();
                }}
              >
                <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap">New journal</span>
              </Command.Item>
            </Command.Group>
            <Command.Group heading="Notes" className={groupCls}>
              {visibleSemantic.length > 0 ? (
                visibleSemantic.map((entry) => (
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
                      <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{entry.title}</span>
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
              ) : (
                visibleLexical.map((entry) => (
                  <Command.Item
                    key={entry.title}
                    className={itemCls}
                    value={`${entry.title} ${entry.text}`}
                    onSelect={() => {
                      navigate(entry.title);
                      closeAndReset();
                    }}
                  >
                    <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{entry.title}</span>
                  </Command.Item>
                ))
              )}
            </Command.Group>
            {searching && (
              <div className="py-2.5 px-2 text-[12.5px] text-muted-foreground text-center">
                Searching related notes…
              </div>
            )}
            {!searching && semanticFailed && query.trim() && (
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
              <span className="inline-flex items-center h-[18px] px-[5px] rounded bg-secondary border border-border text-[10.5px] text-muted-foreground/90 font-medium">↵</span>
              open
            </span>
            <span className="inline-flex items-center gap-[5px] text-[11px] text-muted-foreground/80">
              <span className="inline-flex items-center h-[18px] px-[5px] rounded bg-secondary border border-border text-[10.5px] text-muted-foreground/90 font-medium">esc</span>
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
      <Palette
        navigate={this.navigate}
        createNewNote={this.createNewNote}
        createNewJournal={this.createNewJournal}
      />,
    );
  }

  refresh(_changedTiddlers: Record<string, boolean>): boolean {
    return false;
  }

  destroy(): void {
    this.root?.unmount();
    this.root = null;
  }

  private navigate = (title: string): void => {
    this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
  };

  private shouldOpenReadonly = (title: string): boolean => {
    const fields = $tw.wiki.getTiddler(title)?.fields;
    return String(fields?.["editor.readonly"] ?? "").toLowerCase() === "yes";
  };

  private openInEditMode = (title: string): void => {
    if (this.shouldOpenReadonly(title)) return;
    this.dispatchEvent({
      type: "tm-new-tiddler",
      title,
    });
  };

  private createNewNote = (): void => {
    const untitledTitle = getUntitledNoteTitle();
    const existingTitle = findExistingUntitledTitle($tw.wiki, untitledTitle);
    if (existingTitle) {
      this.navigate(existingTitle);
      this.openInEditMode(existingTitle);
      return;
    }
    $tw.wiki.addTiddler(new $tw.Tiddler({ title: untitledTitle, text: "", type: "text/x-markdown" }));
    this.navigate(untitledTitle);
    this.openInEditMode(untitledTitle);
  };

  private createNewJournal = (): void => {
    const titleTemplate = $tw.wiki.getTiddlerText("$:/config/NewJournal/Title", "YYYY-0MM-0DD");
    const title = $tw.utils.formatDateString(new Date(), titleTemplate);
    const configuredText = $tw.wiki.getTiddlerText("$:/config/NewJournal/Text", "");
    const text = configuredText || title;
    const configTagsTiddler = $tw.wiki.getTiddler("$:/config/NewJournal/Tags");
    const tagList = [
      ...parseTags($tw.wiki.getTiddlerText("$:/config/NewJournal/Tags", "")),
      ...parseTags(configTagsTiddler?.fields?.tags),
    ].join(" ");

    this.dispatchEvent({
      type: "tm-new-tiddler",
      title,
      text,
      tags: tagList.trim(),
    });
  };
}

if ($tw.browser) {
  exports["tiddly-cmdk"] = CmdkWidget;
}
