import { useEffect, useMemo, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Command } from "cmdk";
import { findExistingUntitledDraftTitle, getUntitledNoteTitle } from "./quick-capture";
import { toPlainSnippet } from "./snippet";

declare const $tw: {
  browser: boolean;
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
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

  return (
    <Command.Dialog
      open={open}
      shouldFilter={false}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setQuery("");
      }}
      label="Command Menu"
      className="flex max-h-[72vh] w-full flex-col overflow-hidden rounded-xl border border-[color:rgba(15,14,12,0.07)] bg-white shadow-[0_0_0_0.5px_rgba(15,14,12,0.05),0_1px_1px_rgba(15,14,12,0.025),0_4px_14px_-8px_rgba(15,14,12,0.08)]"
      overlayClassName="fixed inset-0 z-[999] bg-[rgba(15,14,12,0.25)] [backdrop-filter:blur(2px)]"
    >
      <Command.Input
        className="w-full border-0 border-b border-[color:rgba(15,14,12,0.07)] bg-transparent px-[18px] py-4 text-[15px] text-[#1a1916] outline-0"
        value={query}
        onValueChange={setQuery}
        placeholder="Search, jump, or run a command…"
      />
      <Command.List className="overflow-y-auto p-2">
        <Command.Group heading="Actions">
          <Command.Item
            className="flex min-h-[42px] cursor-pointer flex-col items-stretch justify-center gap-1 rounded-md px-2.5 py-1.5 text-[12.5px] text-[#38362f] aria-selected:bg-[rgba(15,14,12,0.07)] aria-selected:text-[#1a1916]"
            onSelect={() => {
              createNewNote();
              closeAndReset();
            }}
          >
            <span className="flex-1 truncate whitespace-nowrap">New note</span>
          </Command.Item>
          <Command.Item
            className="flex min-h-[42px] cursor-pointer flex-col items-stretch justify-center gap-1 rounded-md px-2.5 py-1.5 text-[12.5px] text-[#38362f] aria-selected:bg-[rgba(15,14,12,0.07)] aria-selected:text-[#1a1916]"
            onSelect={() => {
              createNewJournal();
              closeAndReset();
            }}
          >
            <span className="flex-1 truncate whitespace-nowrap">New journal</span>
          </Command.Item>
        </Command.Group>
        <Command.Group heading="Notes">
          {visibleSemantic.length > 0 ? (
            visibleSemantic.map((entry) => (
              <Command.Item
                key={entry.title}
                className="flex min-h-[42px] cursor-pointer flex-col items-stretch justify-center gap-1 rounded-md px-2.5 py-1.5 text-[12.5px] text-[#38362f] aria-selected:bg-[rgba(15,14,12,0.07)] aria-selected:text-[#1a1916]"
                value={`${entry.title} ${toPlainSnippet(entry.snippet)}`}
                onSelect={() => {
                  navigate(entry.title);
                  closeAndReset();
                }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="flex-1 truncate whitespace-nowrap">{entry.title}</span>
                  {entry.matchKinds?.length ? (
                    <span className="inline-flex shrink-0 items-center gap-1" aria-label="Match kinds">
                      {entry.matchKinds.slice(0, 3).map((kind) => (
                        <span key={`${entry.title}-${kind}`} className="rounded-full border border-[color:color-mix(in_srgb,#1f6f4f_32%,rgba(15,14,12,0.12))] bg-[rgba(31,111,79,0.12)] px-1.5 py-[1px] text-[10px] leading-[1.4] text-[#185a40]">
                          {kind}
                        </span>
                      ))}
                    </span>
                  ) : null}
                </span>
                {entry.snippet ? (
                  <span className="truncate whitespace-nowrap text-[11px] text-[#a09c92]">{toPlainSnippet(entry.snippet)}</span>
                ) : null}
              </Command.Item>
            ))
          ) : (
            visibleLexical.map((entry) => (
              <Command.Item
                key={entry.title}
                className="flex min-h-[42px] cursor-pointer flex-col items-stretch justify-center gap-1 rounded-md px-2.5 py-1.5 text-[12.5px] text-[#38362f] aria-selected:bg-[rgba(15,14,12,0.07)] aria-selected:text-[#1a1916]"
                value={`${entry.title} ${entry.text}`}
                onSelect={() => {
                  navigate(entry.title);
                  closeAndReset();
                }}
              >
                <span className="flex-1 truncate whitespace-nowrap">{entry.title}</span>
              </Command.Item>
            ))
          )}
        </Command.Group>
        {searching && <div className="px-2.5 py-3 text-xs text-[#a09c92]">Searching related notes…</div>}
        {!searching && semanticFailed && query.trim() && (
          <div className="px-2.5 py-3 text-xs text-[#a09c92]">Semantic search unavailable, showing lexical matches.</div>
        )}
        <Command.Empty className="px-2.5 py-3 text-xs text-[#a09c92]">No results found.</Command.Empty>
      </Command.List>
      <div className="flex items-center gap-3 border-t border-[color:rgba(15,14,12,0.07)] px-3.5 py-2 text-[10.5px] text-[#a09c92]">
        <span className="flex items-center gap-1"><span className="text-[10px] font-medium text-[#a09c92]">↵</span> open</span>
        <span className="flex items-center gap-1"><span className="text-[10px] font-medium text-[#a09c92]">esc</span> close</span>
      </div>
    </Command.Dialog>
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

  private createNewNote = (): void => {
    const untitledTitle = getUntitledNoteTitle();
    const existingDraftTitle = findExistingUntitledDraftTitle($tw.wiki, untitledTitle);
    if (existingDraftTitle) {
      this.navigate(existingDraftTitle);
      return;
    }

    this.dispatchEvent({
      type: "tm-new-tiddler",
      title: untitledTitle,
      text: "",
    });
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
