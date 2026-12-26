import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Command } from "cmdk";
import { Search } from "lucide-react";
import { buildSearchEntries, matchRank } from "./search-entries";
import { toPlainSnippet } from "../lib/snippet";
import { listPaletteCommands, type PaletteCommand } from "./commands";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import { NoteKind } from "../components/note-type-icon";
import { listNoteTypes, NEW_NOTE_EVENT, noteTypeOf, type NoteType, type NoteTypeWiki } from "../lib/note-types";
import { canPublish, openPublish, PUBLISH_LABEL } from "../lib/publish-entry";
import type { TwRequire } from "../lib/tw-widget";
import { GRAPH_VIEW_TITLE } from "../tiddly-graph/shared";
import { useDebouncedValue } from "../lib/use-debounced-value";

declare const $tw: {
  browser: boolean;
  wiki: NoteTypeWiki & { getTiddlerText(title: string, defaultText?: string): string };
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

/** The shell creates and opens the note, as its New… menu does. */
const create = (type: NoteType): void => {
  window.dispatchEvent(new CustomEvent(NEW_NOTE_EVENT, { detail: type.id }));
};

interface PaletteProps {
  navigate: (title: string) => void;
}

const SEMANTIC_SEARCH_DELAY_MS = 150;

/** A note's row value: the same after either search, and never an action's id. cmdk trims values. */
const noteValue = (title: string): string => `note:${title}`.trim();

function Palette({ navigate }: PaletteProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // Each semantic search scans every note in Rust, so wait for typing to pause.
  const searchQuery = useDebouncedValue(query, SEMANTIC_SEARCH_DELAY_MS);
  const [semanticResults, setSemanticResults] = useState<SemanticSearchResult[]>([]);
  // The text `semanticResults` is for; the input can be ahead of it.
  const [semanticQuery, setSemanticQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [semanticFailed, setSemanticFailed] = useState(false);
  // The highlighted row, and the one the user moved to ("" if none).
  const [selected, setSelected] = useState("");
  const chosen = useRef("");
  // True while cmdk handles a key or the pointer: it also changes the selection by itself.
  const picking = useRef(false);
  const entries = useMemo(() => buildSearchEntries($tw.wiki), [open]);

  // Registered commands act on the tiddler at the top of the story (as the Inspector shows).
  const target = useMemo(() => {
    const top = $tw.wiki.filterTiddlers("[list[$:/StoryList]]")[0] ?? "";
    return top && !top.startsWith("$:/") ? top : "";
  }, [open]);
  const [pending, setPending] = useState<PaletteCommand | null>(null);
  const noteTypes = useMemo(() => (open ? listNoteTypes($tw.wiki) : []), [open]);

  useEffect(() => {
    // The plain note is always the first kind.
    const createNewNote = () => create(listNoteTypes($tw.wiki)[0]);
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
    window.addEventListener("keydown", onKey);
    window.addEventListener("tiddly-ui-cmdk-open", onOpen as EventListener);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("tiddly-ui-cmdk-open", onOpen as EventListener);
    };
  }, [open]);

  useEffect(() => {
    if (!open || pending) return;
    const trimmed = searchQuery.trim();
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
        setSemanticQuery(trimmed);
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
  }, [open, searchQuery, pending]);

  const lowered = query.trim().toLowerCase();
  const lexicalResults = lowered
    ? entries.filter((entry) => {
        return (
          entry.title.toLowerCase().includes(lowered) ||
          entry.text.toLowerCase().includes(lowered) ||
          matchRank(lowered, entry) > 0
        );
      })
    : entries;

  const inTitle = (note: { title: string }) => Number(note.title.toLowerCase().includes(lowered));
  const tagsOf = useMemo(() => new Map(entries.map((entry) => [entry.title, entry.tags])), [entries]);
  // Every word in the title, then in title and tags, then the rest; the rest keep title matches first.
  const byWords = ({ title }: { title: string }) =>
    Math.max(1, matchRank(lowered, { title, tags: tagsOf.get(title) ?? [], text: "" }));
  const titlesFirst = <T extends { title: string }>(notes: T[]) =>
    [...notes].sort((a, b) => byWords(b) - byWords(a) || inTitle(b) - inTitle(a));
  // Until the search for the typed text returns, list its title and text matches.
  const visibleSemantic = semanticQuery === query.trim() ? titlesFirst(semanticResults).slice(0, 25) : [];
  const visibleLexical = titlesFirst(lexicalResults).slice(0, 25);
  const matches = (label: string) => label.toLowerCase().includes(lowered);
  const commands = listPaletteCommands($tw as unknown as Record<string, unknown>).filter(
    (command) => !command.disabled && matches(command.label),
  );
  const tiddlerCommands = target ? commands.filter((command) => command.scope !== "app") : [];
  const appCommands = commands.filter((command) => command.scope === "app");
  const actions = [
    ...noteTypes.map((type) => ({ id: `new:${type.id}`, label: type.command, run: () => create(type) })),
    ...(canPublish() ? [{ id: "publish", label: PUBLISH_LABEL, run: openPublish }] : []),
  ].filter((action) => matches(action.label));
  const kindOf = (title: string) => noteTypeOf(noteTypes, $tw.wiki.getTiddler(title)?.fields ?? {});
  const kindMark = (title: string) => {
    const kind = kindOf(title);
    return kind && <NoteKind type={kind} />;
  };
  // A new query or new results start at the top, or further down if the highlighted row is there.
  const listRef = useRef<HTMLDivElement>(null);
  const results = (visibleSemantic.length > 0 ? visibleSemantic : visibleLexical).map((note) => note.title).join("\n");
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = 0;
    const frame = requestAnimationFrame(() =>
      list.querySelector('[cmdk-item][aria-selected="true"]')?.scrollIntoView({ block: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [query, results]);
  const pendingOptions = pending?.options?.(target, query) ?? [];

  // Every row's value, in the order shown.
  const rowValues = (
    pending
      ? pendingOptions.map((option) => option.label)
      : [
          ...[...tiddlerCommands, ...appCommands, ...actions].map((row) => row.id),
          ...(visibleSemantic.length > 0 ? visibleSemantic : visibleLexical).map((note) => noteValue(note.title)),
        ]
  ).map((value) => value.trim());

  // Keep the user's row while it is listed, else highlight the first one.
  useLayoutEffect(() => {
    if (!open || !rowValues.includes(chosen.current)) chosen.current = "";
    const next = chosen.current || (rowValues[0] ?? "");
    if (next !== selected) setSelected(next);
  }, [open, rowValues, selected]);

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
    "cmdk-item flex items-center gap-2 h-8 max-md:h-[44px] px-2 rounded-md text-[13px] text-foreground/85 cursor-pointer" +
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
      <DialogContent
        className="p-0 outline-none"
        onPointerDownOutside={closeAndReset}
        onKeyDown={() => (picking.current = false)}
        onPointerMove={() => (picking.current = false)}
      >
        <DialogTitle className="sr-only">Command Menu</DialogTitle>
        <DialogDescription className="sr-only">Search notes and run quick actions.</DialogDescription>
        <Command
          shouldFilter={false}
          className="flex flex-col overflow-hidden"
          value={selected}
          onValueChange={(value) => {
            setSelected(value);
            if (picking.current) chosen.current = value;
          }}
          onKeyDownCapture={() => (picking.current = true)}
          onPointerMoveCapture={() => (picking.current = true)}
        >
          <div className="flex items-center gap-[9px] px-3.5 h-[46px] border-b border-border shrink-0">
            <Search className="text-muted-foreground" />
            <Command.Input
              className="flex-1 bg-transparent border-0 outline-none text-[13.5px] text-foreground placeholder:text-muted-foreground p-0 font-[inherit]"
              value={query}
              onValueChange={setQuery}
              placeholder={pending ? (pending.placeholder ?? pending.label) : "Search, jump, or run a command…"}
            />
          </div>
          <Command.List ref={listRef} className="flex-1 overflow-y-auto p-1.5 [scrollbar-width:thin]">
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
                {actions.length > 0 && (
                  <Command.Group heading="Actions" className={groupCls}>
                    {actions.map((action) => (
                      <Command.Item
                        key={action.id}
                        className={itemCls}
                        value={action.id}
                        onSelect={() => {
                          action.run();
                          closeAndReset();
                        }}
                      >
                        <span className="lbl flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                          {action.label}
                        </span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                )}
                <Command.Group heading="Notes" className={groupCls}>
                  {visibleSemantic.length > 0
                    ? visibleSemantic.map((entry) => (
                        <Command.Item
                          key={entry.title}
                          className={itemCls}
                          value={noteValue(entry.title)}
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
                          {kindMark(entry.title)}
                          {entry.snippet && !kindOf(entry.title)?.fields.type?.startsWith("application/") ? (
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
                          value={noteValue(entry.title)}
                          onSelect={() => {
                            navigate(entry.title);
                            closeAndReset();
                          }}
                        >
                          <span className="lbl flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                            {entry.title}
                          </span>
                          {kindMark(entry.title)}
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
    this.root.render(<Palette navigate={this.navigate} />);
  }

  refresh(_changedTiddlers: Record<string, boolean>): boolean {
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = null;
  }

  private navigate = (title: string): void => {
    // The shell sends other navigation back to the graph while it is open.
    if ($tw.wiki.filterTiddlers("[list[$:/StoryList]]").includes(GRAPH_VIEW_TITLE)) {
      window.dispatchEvent(new CustomEvent("tiddly-shell:navigate-open-solo", { detail: { title } }));
      return;
    }
    this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
  };
}

if ($tw.browser) {
  exports["tiddly-cmdk"] = CmdkWidget;
}
