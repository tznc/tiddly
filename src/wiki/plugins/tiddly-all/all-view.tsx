import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { ChevronRight } from "lucide-react";
import { Collapsible } from "radix-ui";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { NoteKind } from "../components/note-type-icon";
import { listNoteTypes, noteTypeOf, type NoteType } from "../lib/note-types";
import { WikitextPreview } from "../tiddly-editor/wikitext/WikitextPreview";
import {
  ALL_VIEW_TITLE,
  collectAllTags,
  filterNoteSummaries,
  listAllNoteSummaries,
  sortNoteSummaries,
  type AllNoteSummary,
  type AllSort,
} from "./all-core";

declare const $tw: {
  Tiddler: new (...args: unknown[]) => unknown;
  syncer?: { tiddlerInfo?: Record<string, unknown> };
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
    filterTiddlers(filter: string, widgetCtx?: unknown): string[];
    getTiddlerList(title: string): string[];
  };
};

type AllTiddlerFields = { text?: unknown; type?: unknown; [key: string]: unknown };
type AllBridge = { tw_get_tiddler: (title: string) => Promise<AllTiddlerFields> };

declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: Partial<AllBridge> };

const BRIDGE_MISSING_ERROR = "All view bridge is unavailable: window.__TW_TAURI_BRIDGE__ is missing.";
const BRIDGE_GET_TIDDLER_MISSING_ERROR = "All view bridge is unavailable: tw_get_tiddler API is missing.";

function requireAllBridge(): AllBridge {
  const bridge = window.__TW_TAURI_BRIDGE__;
  if (!bridge) throw new Error(BRIDGE_MISSING_ERROR);
  if (typeof bridge.tw_get_tiddler !== "function") throw new Error(BRIDGE_GET_TIDDLER_MISSING_ERROR);
  return bridge as AllBridge;
}

type NoteBody = { text: string; type: string };

/** Fetches a note's full body on demand and caches it back into the wiki store. */
async function loadNoteBody(title: string): Promise<NoteBody> {
  const bridge = requireAllBridge();
  const fetched = await bridge.tw_get_tiddler(title);
  const text = typeof fetched.text === "string" ? fetched.text : "";
  const type = typeof fetched.type === "string" ? fetched.type : "text/vnd.tiddlywiki";
  const existing = $tw.wiki.getTiddler(title);
  $tw.wiki.addTiddler(new $tw.Tiddler({ title }, existing, fetched));
  return { text, type };
}

/** The body if the wiki store already holds it, so a preview that was left open has its height at once. */
function storedBody(title: string): NoteBody | null {
  const { text, type } = $tw.wiki.getTiddler(title)?.fields ?? {};
  if (typeof text !== "string") return null;
  return { text, type: typeof type === "string" ? type : "text/vnd.tiddlywiki" };
}

// Module state lasts until the wiki loads again.
let keptQuery = "";
let keptTags: string[] = [];
let keptSort: AllSort = "changed";
let keptScroll = 0;
const keptOpen = new Set<string>();

interface AllListRowProps {
  note: AllNoteSummary;
  kind?: NoteType;
  navigate: (title: string) => void;
}

function AllListRow({ note, kind, navigate }: AllListRowProps): ReactElement {
  const [open, setOpen] = useState(() => keptOpen.has(note.title));
  const [body, setBody] = useState(() => (open ? storedBody(note.title) : null));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || body) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadNoteBody(note.title)
      .then((result) => {
        if (!cancelled) setBody(result);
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
  }, [open, body, note.title]);

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={(next) => {
        if (next) keptOpen.add(note.title);
        else keptOpen.delete(note.title);
        setOpen(next);
      }}
      className="rounded-md border border-border bg-card"
    >
      <Collapsible.Trigger asChild>
        <button
          type="button"
          className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-sm"
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <span
              className={`shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`}
              aria-hidden
            >
              <ChevronRight />
            </span>
            <span className="truncate font-medium text-foreground">{note.title}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {note.tags
              .filter((tag) => !kind || !tag.startsWith("$:/"))
              .slice(0, 4)
              .map((tag) => (
                <Badge key={tag}>{tag}</Badge>
              ))}
            {kind && <NoteKind type={kind} />}
          </span>
        </button>
      </Collapsible.Trigger>
      <Collapsible.Content className="border-t border-border px-3 py-2">
        <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{note.modified || note.created}</span>
          <Button type="button" onClick={() => navigate(note.title)}>
            Open
          </Button>
        </div>
        {loading ? <div className="text-xs text-muted-foreground">Loading…</div> : null}
        {error ? (
          <div className="rounded border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
            {error}
          </div>
        ) : null}
        {body && kind && !body.type.startsWith("text/") ? (
          <div className="text-xs text-muted-foreground">{kind.description}</div>
        ) : body ? (
          <WikitextPreview text={body.text} title={note.title} className="tiddly-all-body max-w-none text-sm" />
        ) : null}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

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
  const sectionRef = useRef<HTMLElement>(null);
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
  }, [query, activeTags, sort]);

  // Runs after the rows and their previews are drawn: an effect of a child runs before its parent's.
  useEffect(() => {
    const section = sectionRef.current;
    const scroller = section?.closest("main");
    if (!section || !scroller || notes.length === 0) return;
    if (!scrollRestored.current) {
      scrollRestored.current = true;
      scroller.scrollTop = keptScroll;
    }
    // Opening another page scrolls to the top while this one is still drawn, so the story list decides.
    const keep = (): void => {
      if (section.isConnected && $tw.wiki.getTiddlerList("$:/StoryList").includes(ALL_VIEW_TITLE)) {
        keptScroll = scroller.scrollTop;
      }
    };
    scroller.addEventListener("scroll", keep);
    return () => scroller.removeEventListener("scroll", keep);
  }, [notes]);

  const allTags = useMemo(() => collectAllTags(notes), [notes]);
  const types = listNoteTypes($tw.wiki);
  const filtered = useMemo(
    () => sortNoteSummaries(filterNoteSummaries(notes, { query, tags: activeTags }), sort),
    [notes, query, activeTags, sort],
  );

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
            {allTags.map((tag) => (
              <Button
                key={tag}
                type="button"
                aria-pressed={activeTags.includes(tag)}
                className="h-7 px-2 py-0 text-xs aria-pressed:border-transparent aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90 aria-pressed:hover:text-primary-foreground"
                onClick={() => toggleTag(tag)}
              >
                {noteTypeOf(types, { tags: [tag] })?.name ?? tag}
              </Button>
            ))}
            {filtering ? (
              <Button
                type="button"
                className="ml-auto h-7 px-2 py-0 text-xs"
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

      <div className="mb-3 flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          Showing {filtered.length} of {notes.length} notes
        </span>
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

      <div className="flex flex-col gap-2">
        {filtered.map((note) => (
          <AllListRow
            key={note.title}
            note={note}
            kind={noteTypeOf(types, $tw.wiki.getTiddler(note.title)?.fields ?? {})}
            navigate={navigate}
          />
        ))}
        {filtered.length === 0 ? (
          <div className="text-sm text-muted-foreground">No notes match the current filters.</div>
        ) : null}
      </div>
    </section>
  );
}
