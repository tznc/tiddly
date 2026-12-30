import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { ChevronDown, ChevronRight, ChevronUp } from "lucide-react";
import { Collapsible } from "radix-ui";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { NoteKind } from "../components/note-type-icon";
import { listNoteTypes, noteTypeOf } from "../lib/note-types";
import { notePreview } from "../lib/snippet";
import { treeOf } from "../lib/tree-family";
import { ExportNotesButton } from "../tiddly-docs/export-dialog";
import { WikitextPreview } from "../tiddly-editor/wikitext/WikitextPreview";
import { DRAWN_STYLES } from "../lib/text-styles";
import { isMarkdownTiddlerType } from "../shared-utils";
import { parseTwList } from "../shared-tags";
import {
  ALL_VIEW_TITLE,
  collectAllTags,
  filterNoteSummaries,
  listAllNoteSummaries,
  mostUsedTags,
  sortNoteSummaries,
  type AllNoteSummary,
  type AllSort,
} from "./all-core";

declare const $tw: {
  syncer?: { tiddlerInfo?: Record<string, unknown> };
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    filterTiddlers(filter: string, widgetCtx?: unknown): string[];
    getTiddlerList(title: string): string[];
  };
};

type AllTiddlerFields = { text?: unknown; type?: unknown; [key: string]: unknown };
type AllBridge = { tw_get_tiddler: (title: string) => Promise<AllTiddlerFields> };

declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: Partial<AllBridge> };

const SHORT_TAG_COUNT = 8;
const PAGE_SIZE = 100;
const CHIP_CLASS = "h-7 px-2 py-0 text-xs";

const BRIDGE_MISSING_ERROR = "All view bridge is unavailable: window.__TW_TAURI_BRIDGE__ is missing.";
const BRIDGE_GET_TIDDLER_MISSING_ERROR = "All view bridge is unavailable: tw_get_tiddler API is missing.";

function requireAllBridge(): AllBridge {
  const bridge = window.__TW_TAURI_BRIDGE__;
  if (!bridge) throw new Error(BRIDGE_MISSING_ERROR);
  if (typeof bridge.tw_get_tiddler !== "function") throw new Error(BRIDGE_GET_TIDDLER_MISSING_ERROR);
  return bridge as AllBridge;
}

type NoteBody = { text: string; type: string };

function bodyOf(fields: AllTiddlerFields): NoteBody {
  const text = typeof fields.text === "string" ? fields.text : "";
  const type = typeof fields.type === "string" ? fields.type : "text/vnd.tiddlywiki";
  return { text, type };
}

// Module state lasts until the wiki loads again.
let keptQuery = "";
let keptTags: string[] = [];
let keptSort: AllSort = "changed";
let keptShowAllTags = false;
let keptScroll = 0;
// How many rows Show more has reached, for one choice of filter and sort.
let keptMore = { view: "", limit: PAGE_SIZE };
const keptOpen = new Set<string>();

/** How far down the page an element starts, without what is scrolled. */
const pageTop = (element: HTMLElement | null): number =>
  element ? element.offsetTop + pageTop(element.offsetParent as HTMLElement | null) : 0;

interface AllListRowProps {
  title: string;
  /** The stored note. A change replaces it, which draws the row again. */
  stored: ReturnType<typeof $tw.wiki.getTiddler>;
  tree: string;
  /** The first words of a tree card. */
  preview: string;
  kindName?: string;
  kindIcon?: string;
  kindDescription?: string;
  navigate: (title: string) => void;
}

// Only the values above decide what a row shows, so a change to another note leaves it alone.
const AllListRow = memo(function AllListRow(props: AllListRowProps): ReactElement {
  const { title, stored, tree, preview, kindName, kindIcon, kindDescription, navigate } = props;
  const [open, setOpen] = useState(() => keptOpen.has(title));
  const [fetched, setFetched] = useState<NoteBody | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Never write the body back to the store: the syncer would save it over the file, and over unsaved words.
  const loaded = stored && typeof stored.fields.text === "string" && !("_is_skinny" in stored.fields);
  const body = loaded ? bodyOf(stored.fields) : fetched;

  useEffect(() => {
    if (!open || loaded) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => bodyOf(await requireAllBridge().tw_get_tiddler(title)))()
      .then((result) => {
        if (!cancelled) setFetched(result);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // `stored` is replaced when the note changes, so a fetched body is read again.
  }, [open, loaded, stored, title]);

  const tags = parseTwList(stored?.fields.tags).filter((tag) => !kindName || !tag.startsWith("$:/"));
  const date = String(stored?.fields.modified ?? "").trim() || String(stored?.fields.created ?? "").trim();

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={(next) => {
        if (next) keptOpen.add(title);
        else keptOpen.delete(title);
        setOpen(next);
      }}
      className="rounded-md border border-border bg-card"
    >
      <div className="flex items-center px-3 text-sm">
        <Collapsible.Trigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={open ? "Hide preview" : "Show preview"}
            className="-ml-1 text-muted-foreground pointer-coarse:-ml-3"
          >
            <ChevronRight className={`transition-transform ${open ? "rotate-90" : ""}`} aria-hidden />
          </Button>
        </Collapsible.Trigger>
        <button
          type="button"
          dir="auto"
          className={`min-w-0 cursor-pointer self-stretch truncate rounded-sm px-1 py-2 text-left font-medium text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring ${tree ? "max-w-[60%]" : "flex-1"}`}
          onClick={() => navigate(title)}
        >
          {title}
        </button>
        {tree && (
          <span className="ml-1 min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {[`in ${tree}`, preview].filter(Boolean).join(" · ")}
          </span>
        )}
        <span className="ml-1 flex max-w-[33%] min-w-0 items-center justify-end gap-1 md:max-w-[50%]">
          {tags.slice(0, 2).map((tag, i) => (
            <Badge
              key={tag}
              title={tag}
              dir="auto"
              className={`block max-w-[72px] min-w-0 truncate md:max-w-[120px] ${i ? "max-md:hidden" : ""}`}
            >
              {tag}
            </Badge>
          ))}
          {/* A phone has room for one tag, so it counts from the second. */}
          {[1, 2].map(
            (shown) =>
              tags.length > shown && (
                <span
                  key={shown}
                  title={tags.slice(shown).join(", ")}
                  className={`shrink-0 text-xs text-muted-foreground ${shown === 1 ? "md:hidden" : "max-md:hidden"}`}
                >
                  +{tags.length - shown}
                </span>
              ),
          )}
          {kindName && (
            // The kind's name is as wide as a tag, so a phone shows its icon only.
            <span className="flex shrink-0 max-md:*:gap-0 max-md:*:text-[0px]">
              <NoteKind type={{ name: kindName, icon: kindIcon! }} />
            </span>
          )}
        </span>
      </div>
      <Collapsible.Content className="border-t border-border px-3 py-2">
        <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{date}</span>
          <Button type="button" onClick={() => navigate(title)}>
            Open
          </Button>
        </div>
        {loading && !body ? <div className="text-xs text-muted-foreground">Loading…</div> : null}
        {error && !loaded ? (
          <div className="rounded border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
            {error}
          </div>
        ) : null}
        {body && kindName && !body.type.startsWith("text/") ? (
          <div className="text-xs text-muted-foreground">{kindDescription}</div>
        ) : body ? (
          <WikitextPreview
            reading
            text={body.text}
            type={isMarkdownTiddlerType(body) ? body.type : undefined}
            title={title}
            className={`tiddly-all-body max-w-none ${DRAWN_STYLES}`}
          />
        ) : null}
      </Collapsible.Content>
    </Collapsible.Root>
  );
});

interface AllListPageProps {
  navigate: (title: string) => void;
  /** Bump to force a re-scan of the wiki store (e.g. from the widget's TW `refresh`). */
  version?: number;
}

export function AllListPage({ navigate, version }: AllListPageProps): ReactElement {
  const [notes, setNotes] = useState<AllNoteSummary[]>([]);
  const [query, setQuery] = useState(keptQuery);
  const [activeTags, setActiveTags] = useState(keptTags);
  const [sort, setSort] = useState(keptSort);
  const [showAllTags, setShowAllTags] = useState(keptShowAllTags);
  const [more, setMore] = useState(keptMore);
  const sectionRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const focusRow = useRef<number | null>(null);
  const lastShown = useRef({ view: "", title: "" });
  const scrollRestored = useRef(false);

  useEffect(() => {
    const syncerTitles = Object.keys($tw.syncer?.tiddlerInfo ?? {});
    const next = listAllNoteSummaries($tw.wiki, syncerTitles);
    const tags = collectAllTags(next);
    setNotes(next);
    setActiveTags((prev) => prev.filter((tag) => tags.includes(tag)));
    // `version` is a re-scan trigger only; the effect always reads the latest wiki state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  useEffect(() => {
    keptQuery = query;
    keptTags = activeTags;
    keptSort = sort;
    keptShowAllTags = showAllTags;
    keptMore = more;
  }, [query, activeTags, sort, showAllTags, more]);

  // Runs after the rows and their previews are drawn: an effect of a child runs before its parent's.
  useEffect(() => {
    const section = sectionRef.current;
    const scroller = section?.closest("main");
    if (!section || !scroller || notes.length === 0) return;
    // Kept from the top of this page, as the notes above it can change.
    const start = () => pageTop(section) - pageTop(scroller);
    if (!scrollRestored.current) {
      scrollRestored.current = true;
      if (keptScroll > 0) {
        scroller.scrollTop = keptScroll + start();
        section.dataset.keptPlace = "";
      }
    }
    // Opening another page scrolls to the top while this one is still drawn, so the story list decides.
    const keep = (): void => {
      if (section.isConnected && $tw.wiki.getTiddlerList("$:/StoryList").includes(ALL_VIEW_TITLE)) {
        keptScroll = scroller.scrollTop - start();
      }
    };
    scroller.addEventListener("scroll", keep);
    return () => scroller.removeEventListener("scroll", keep);
  }, [notes]);

  const allTags = useMemo(() => collectAllTags(notes), [notes]);
  const topTags = useMemo(() => new Set(mostUsedTags(notes, SHORT_TAG_COUNT)), [notes]);
  const shownTags = showAllTags ? allTags : allTags.filter((tag) => topTags.has(tag) || activeTags.includes(tag));
  const types = listNoteTypes($tw.wiki);
  // The field takes each key at once; the list follows when React has time.
  const listQuery = useDeferredValue(query);
  // Sorted once for each change, so that a key in the filter only filters.
  const sorted = useMemo(() => sortNoteSummaries(notes, sort), [notes, sort]);
  const filtered = useMemo(
    () => filterNoteSummaries(sorted, { query: listQuery, tags: activeTags }),
    [sorted, listQuery, activeTags],
  );

  // Another filter or sort starts from the first rows again.
  const view = JSON.stringify([listQuery, activeTags, sort]);
  if (more.view !== view) setMore({ view, limit: PAGE_SIZE });
  const limit = more.view === view ? more.limit : PAGE_SIZE;
  // A change can push the last row past the limit. Keep it, with its focus and preview.
  const last = lastShown.current;
  const pushed = last.view === view ? filtered.findIndex((note) => note.title === last.title) : -1;
  const shown = filtered.slice(0, pushed >= limit && pushed < limit + PAGE_SIZE ? pushed + 1 : limit);
  useEffect(() => {
    lastShown.current = { view, title: shown.at(-1)?.title ?? "" };
  });

  // The button that had the focus moves down or goes, so the focus goes to the title of the first new row.
  useEffect(() => {
    if (focusRow.current === null) return;
    listRef.current?.children[focusRow.current]
      ?.querySelector<HTMLElement>("button[dir]")
      ?.focus({ preventScroll: true });
    focusRow.current = null;
  }, [more]);

  const latestNavigate = useRef(navigate);
  latestNavigate.current = navigate;
  const openNote = useCallback((title: string) => latestNavigate.current(title), []);

  const filtering = query !== "" || activeTags.length > 0;

  const toggleTag = (tag: string): void => {
    setActiveTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  return (
    <section ref={sectionRef} className="mx-auto w-full max-w-[900px] bg-transparent p-4">
      <div className="mb-3 text-lg font-semibold text-foreground">All</div>

      <div className="mb-3 flex flex-col gap-2">
        <Input
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder="Filter by title…"
          aria-label="Filter notes by title"
        />
        {allTags.length > 0 || filtering ? (
          <div className="flex flex-wrap items-center gap-1">
            {allTags.length > 0 ? <span className="text-xs text-muted-foreground">Tags:</span> : null}
            {shownTags.map((tag) => (
              <Button
                key={tag}
                type="button"
                dir="auto"
                aria-pressed={activeTags.includes(tag)}
                className={`${CHIP_CLASS} aria-pressed:border-transparent aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90 aria-pressed:hover:text-primary-foreground`}
                onClick={() => toggleTag(tag)}
              >
                {noteTypeOf(types, { tags: [tag] })?.name ?? tag}
              </Button>
            ))}
            {allTags.length > SHORT_TAG_COUNT ? (
              <Button
                type="button"
                aria-expanded={showAllTags}
                className={CHIP_CLASS}
                onClick={() => setShowAllTags((open) => !open)}
              >
                {showAllTags ? "Fewer tags" : `All tags (${allTags.length})`}
                {showAllTags ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
              </Button>
            ) : null}
            {filtering ? (
              <Button
                type="button"
                className={`ml-auto ${CHIP_CLASS}`}
                onClick={() => {
                  setQuery("");
                  setActiveTags([]);
                }}
              >
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          {filtered.length} of {notes.length} notes
        </span>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <ExportNotesButton titles={filtered.map((note) => note.title)} />
          <NativeSelect
            size="sm"
            aria-label="Sort notes"
            value={sort}
            onChange={(e) => setSort(e.target.value as AllSort)}
          >
            <NativeSelectOption value="changed">Recently changed</NativeSelectOption>
            <NativeSelectOption value="newest">Newest</NativeSelectOption>
            <NativeSelectOption value="title">Title A-Z</NativeSelectOption>
          </NativeSelect>
        </div>
      </div>

      <div ref={listRef} className="flex flex-col gap-2">
        {shown.map((note) => {
          const stored = $tw.wiki.getTiddler(note.title);
          const kind = noteTypeOf(types, stored?.fields ?? {});
          const tree = treeOf($tw.wiki, note.title);
          return (
            <AllListRow
              key={note.title}
              title={note.title}
              stored={stored}
              tree={tree}
              preview={tree ? notePreview(stored?.fields ?? {}) : ""}
              kindName={kind?.name}
              kindIcon={kind?.icon}
              kindDescription={kind?.description}
              navigate={openNote}
            />
          );
        })}
        {filtered.length > shown.length ? (
          <Button
            type="button"
            className="self-center"
            onClick={() => {
              focusRow.current = shown.length;
              setMore({ view, limit: shown.length + PAGE_SIZE });
            }}
          >
            Show more ({filtered.length - shown.length} left)
          </Button>
        ) : null}
        {filtered.length === 0 ? (
          <div className="text-sm text-muted-foreground">No notes match the current filters.</div>
        ) : null}
      </div>
    </section>
  );
}
