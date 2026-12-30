import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactElement,
  type RefObject,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { Command, useCommandState } from "cmdk";
import { Search } from "lucide-react";
import { buildSearchEntries, matchRank, recentTitles } from "./search-entries";
import { notePreview } from "../lib/snippet";
import { treeOf } from "../lib/tree-family";
import { parseTwList } from "../shared-tags";
import { listPaletteCommands, matchesCommand, yieldsToNotes, type PaletteCommand } from "./commands";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import { NoteKind } from "../components/note-type-icon";
import { currentNote } from "../lib/note-view";
import {
  listNoteTypes,
  NEW_NOTE_EVENT,
  noteTypeOf,
  typedTitle,
  type NewNoteDetail,
  type NoteType,
  type NoteTypeWiki,
} from "../lib/note-types";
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
};

/** The shell creates and opens the note, as its New… menu does. */
const create = (type: NoteType, title = ""): void => {
  const detail: NewNoteDetail = title ? { id: type.id, title } : type.id;
  window.dispatchEvent(new CustomEvent(NEW_NOTE_EVENT, { detail }));
};

interface PaletteProps {
  navigate: (title: string) => void;
}

const SEMANTIC_SEARCH_DELAY_MS = 150;
const NOTE_LIMIT = 25;

/** A note's row value: the same after either search, and never an action's id. cmdk trims values. */
const noteValue = (title: string): string => `note:${title}`.trim();
// A recent note's row has its own value, so cmdk announces the new row when the note moves to "Notes".
const recentValue = (title: string): string => `recent:${title}`.trim();
const rowKey = (value: string): string => value.replace(/^recent:/, "note:");

type SearchInputProps = ComponentProps<typeof Command.Input> & { listRef: RefObject<HTMLDivElement | null> };

/** cmdk's input keeps announcing the old row when the palette moves the highlight and that row stays listed. */
function SearchInput({ listRef, ...props }: SearchInputProps): ReactElement {
  const value = useCommandState((state) => state.value);
  const [rowId, setRowId] = useState<string>();
  useEffect(() => {
    const rows = [...(listRef.current?.querySelectorAll("[cmdk-item]") ?? [])];
    setRowId(rows.find((row) => row.getAttribute("data-value") === value)?.id);
  });
  return (
    <Command.Input {...props} asChild>
      <input aria-activedescendant={rowId} />
    </Command.Input>
  );
}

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
  // A row can open another note, so the focus must not go back to where the menu was opened.
  const ran = useRef(false);
  const entries = useMemo(() => buildSearchEntries($tw.wiki), [open]);
  const recent = useMemo(() => recentTitles($tw.wiki), [open]);

  // Registered commands act on the current note (as the Inspector shows).
  const target = useMemo(() => {
    const top = currentNote($tw.wiki as unknown as Parameters<typeof currentNote>[0]);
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
      // One more than is listed tells whether related notes were left out.
      .semantic_search(trimmed, NOTE_LIMIT + 1, false)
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
  const visibleSemantic = semanticQuery === query.trim() ? titlesFirst(semanticResults.slice(0, NOTE_LIMIT)) : [];
  // With nothing typed, the recent notes come first and are not listed again.
  const visibleRecent = lowered ? [] : recent;
  const visibleLexical = titlesFirst(lexicalResults.filter((note) => !visibleRecent.includes(note.title))).slice(
    0,
    NOTE_LIMIT,
  );
  const visibleNotes: { title: string; snippet?: string }[] =
    visibleSemantic.length > 0 ? visibleSemantic : visibleLexical;
  const listedTitles = new Set(visibleNotes.map((note) => note.title));
  const truncated =
    lowered !== "" &&
    listedTitles.size === NOTE_LIMIT &&
    ((visibleSemantic.length > 0 && semanticResults.length > NOTE_LIMIT) ||
      lexicalResults.some((note) => !listedTitles.has(note.title)));
  const matches = (label: string) => label.toLowerCase().includes(lowered);
  const commands = listPaletteCommands($tw as unknown as Record<string, unknown>).filter(
    (command) =>
      !command.disabled &&
      (lowered || !command.searchOnly) &&
      !command.hidden?.(target) &&
      matchesCommand(command, lowered),
  );
  const actions = [
    ...noteTypes.map((type) => ({ id: `new:${type.id}`, label: type.command, run: () => create(type) })),
    ...(canPublish() ? [{ id: "publish", label: PUBLISH_LABEL, run: openPublish }] : []),
  ].filter((action) => matches(action.label));
  // A new query or new results start at the top, or further down if the highlighted row is there.
  const listRef = useRef<HTMLDivElement>(null);
  const results = [...visibleRecent, ...visibleNotes.map((note) => note.title)].join("\n");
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
  // A note whose title matches comes before "New…", so Enter opens it.
  const notesFirst = lowered !== "" && visibleNotes.some(inTitle);
  const isBelow = (command: PaletteCommand) => notesFirst && yieldsToNotes(command, lowered);
  const listed = commands.filter((command) => target || command.scope);
  // A page whose whole name is typed comes before everything else.
  const isTypedPage = (command: PaletteCommand) => command.scope === "goto" && command.label.toLowerCase() === lowered;
  const typedPages = listed.filter(isTypedPage);
  // This note's commands, the app's, then the pages, as the groups show them.
  const inGroups = (below: boolean) => {
    const part = listed.filter((command) => !isTypedPage(command) && isBelow(command) === below);
    return [undefined, "app", "goto"].map((scope) => part.filter((command) => command.scope === scope));
  };
  const idsIn = (below: boolean) =>
    inGroups(below)
      .flat()
      .map((command) => command.id);
  // Until the search for the typed text is over, it can still find a note.
  const searched = searchQuery === query && !searching && (semanticFailed || semanticQuery === query.trim());
  const nothingListed = listed.length + actions.length + visibleNotes.length === 0;
  const offered = !pending && searched && nothingListed ? typedTitle(query) : "";
  const offerValue = `create:${offered}`;

  // Every row's value, in the order shown.
  const actionValues = actions.map((action) => action.id);
  const noteValues = visibleNotes.map((note) => noteValue(note.title));
  const rowValues = (
    pending
      ? pendingOptions.map((option) => option.label)
      : offered
        ? [offerValue]
        : lowered
          ? [
              ...typedPages.map((command) => command.id),
              ...idsIn(false),
              ...(notesFirst ? [...noteValues, ...idsIn(true), ...actionValues] : [...actionValues, ...noteValues]),
            ]
          : [
              ...visibleRecent.map(recentValue),
              ...inGroups(false)[0].map((command) => command.id),
              ...actionValues,
              ...inGroups(false)[1].map((command) => command.id),
              ...noteValues,
            ]
  ).map((value) => value.trim());

  // Keep the user's row while it is listed, else highlight the first one.
  useLayoutEffect(() => {
    const listed = open && chosen.current && rowValues.find((value) => rowKey(value) === rowKey(chosen.current));
    chosen.current = listed || "";
    const next = chosen.current || (rowValues[0] ?? "");
    if (next !== selected) setSelected(next);
  }, [open, rowValues, selected]);

  const closeAndReset = () => {
    ran.current = true;
    setOpen(false);
    setQuery("");
    setPending(null);
    setSemanticResults([]);
    setSemanticQuery("");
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

  const actionsGroup = actions.length > 0 && (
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
          <span className="lbl flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{action.label}</span>
        </Command.Item>
      ))}
    </Command.Group>
  );

  const runGroup = (heading: string, commands: PaletteCommand[]) =>
    commands.length > 0 && (
      <Command.Group key={heading} heading={heading} className={groupCls}>
        {commands.map((command) => (
          <Command.Item
            key={command.id}
            className={itemCls}
            value={command.id}
            onSelect={() => {
              command.run(target);
              closeAndReset();
            }}
          >
            <span className="lbl flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{command.label}</span>
          </Command.Item>
        ))}
      </Command.Group>
    );

  const commandGroups = (below: boolean) => {
    const [tiddlerCommands, appCommands, pageCommands] = inGroups(below);
    return [
      tiddlerCommands.length > 0 && (
        <Command.Group key="note" heading={`This note: ${target}`} className={groupCls}>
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
              <span className="lbl flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{command.label}</span>
            </Command.Item>
          ))}
        </Command.Group>
      ),
      runGroup("View", appCommands),
      runGroup("Go to", pageCommands),
    ];
  };
  const [noteCommands, viewCommands, pagesGroup] = commandGroups(false);

  /** One line: title, then a card's tree and the note's words (or the excerpt that matched), then its tags. */
  const noteRow = (title: string, excerpt?: string, value = noteValue(title)) => {
    const fields = $tw.wiki.getTiddler(title)?.fields ?? {};
    const kind = noteTypeOf(noteTypes, fields);
    // The text of such a note is data, not words.
    const preview = /^(application|image|audio|video)\//.test(String(fields.type ?? ""))
      ? ""
      : // An excerpt can be all markup, such as an Org title line.
        (excerpt && notePreview({ type: fields.type, text: excerpt })) || notePreview(fields);
    const tree = treeOf($tw.wiki, title);
    const tags = parseTwList(fields.tags).filter((tag) => !tag.startsWith("$:/"));
    return (
      <Command.Item
        key={title}
        className={itemCls}
        value={value}
        onSelect={() => {
          navigate(title);
          closeAndReset();
        }}
      >
        <span dir="auto" className="lbl min-w-0 truncate">
          {title}
        </span>
        {kind && <NoteKind type={kind} />}
        {(tree || preview) && (
          // A phone has room for a card's tree only.
          <span
            className={`min-w-0 flex-1 basis-0 truncate text-[11.5px] text-muted-foreground${tree ? "" : " max-md:hidden"}`}
          >
            {tree && `in ${tree}`}
            {preview && (
              <span className="max-md:hidden">
                {tree && " · "}
                {preview}
              </span>
            )}
          </span>
        )}
        {tags.length > 0 && (
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {tags.slice(0, 2).map((tag) => (
              <Badge
                key={tag}
                dir="auto"
                className="block max-w-[72px] truncate px-1.5 py-0 text-[11px] md:max-w-[120px]"
              >
                {tag}
              </Badge>
            ))}
            {tags.length > 2 && <span className="text-[11px] text-muted-foreground">+{tags.length - 2}</span>}
          </span>
        )}
      </Command.Item>
    );
  };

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
        onPointerDownOutside={() => {
          closeAndReset();
          ran.current = false;
        }}
        onCloseAutoFocus={(event) => {
          if (ran.current) event.preventDefault();
          ran.current = false;
        }}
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
          <div className="flex items-center gap-[9px] px-3.5 h-[46px] border-b border-border shrink-0 max-md:pr-1 pointer-coarse:pr-1">
            <Search className="text-muted-foreground" />
            <SearchInput
              listRef={listRef}
              className="min-w-0 flex-1 bg-transparent border-0 outline-none text-[13.5px] text-foreground placeholder:text-muted-foreground p-0 font-[inherit]"
              value={query}
              onValueChange={setQuery}
              placeholder={pending ? (pending.placeholder ?? pending.label) : "Search, jump, or run a command…"}
            />
            <DialogClose asChild>
              <Button
                variant="ghost"
                className="hidden min-h-[44px] shrink-0 focus-visible:ring-inset max-md:inline-flex pointer-coarse:inline-flex"
                // Else cmdk takes Enter and runs the highlighted row.
                onKeyDown={(event) => event.key === "Enter" && event.stopPropagation()}
              >
                Close
              </Button>
            </DialogClose>
          </div>
          <Command.List
            ref={listRef}
            // Room below a row reached with the arrows, so that the line after the last note shows.
            className={`flex-1 overflow-y-auto p-1.5 [scrollbar-width:thin] ${truncated ? "scroll-pb-12" : ""}`}
          >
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
                {visibleRecent.length > 0 && (
                  <Command.Group heading="Recent" className={groupCls}>
                    {visibleRecent.map((title) => noteRow(title, undefined, recentValue(title)))}
                  </Command.Group>
                )}
                {runGroup("Go to", typedPages)}
                {noteCommands}
                {lowered && viewCommands}
                {pagesGroup}
                {!notesFirst && actionsGroup}
                {!lowered && viewCommands}
                {visibleNotes.length > 0 && (
                  <Command.Group heading="Notes" className={groupCls}>
                    {visibleNotes.map((entry) => noteRow(entry.title, entry.snippet))}
                  </Command.Group>
                )}
                {commandGroups(true)}
                {notesFirst && actionsGroup}
                {offered && (
                  <Command.Item
                    className={itemCls}
                    value={offerValue}
                    onSelect={() => {
                      create(noteTypes[0], offered);
                      closeAndReset();
                    }}
                  >
                    <span className="lbl flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                      New note “{offered}”
                    </span>
                  </Command.Item>
                )}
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
            {!pending && truncated && (
              <div className="py-2.5 px-2 text-xs text-muted-foreground text-center">
                Showing the first {NOTE_LIMIT} notes. Type more to narrow the list.
              </div>
            )}
            {(pending || searched) && (
              <Command.Empty className="py-2.5 px-2 text-[12.5px] text-muted-foreground text-center">
                {pending?.emptyText?.() ?? "No results found."}
              </Command.Empty>
            )}
          </Command.List>
          <div className="flex items-center gap-3 px-3.5 h-9 border-t border-border shrink-0 max-md:hidden pointer-coarse:hidden">
            {rowValues.length > 0 && (
              <span className="inline-flex items-center gap-[5px] text-[11px] text-muted-foreground/80">
                <span className="inline-flex items-center h-[18px] px-[5px] rounded bg-secondary border border-border text-[10.5px] text-muted-foreground/90 font-medium">
                  ↵
                </span>
                {offered ? "create" : "open"}
              </span>
            )}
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
