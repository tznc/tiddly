import { useEffect, useMemo, useState, type ReactElement } from "react";
import { ChevronDown, ChevronRight, ChevronUp } from "lucide-react";
import { Collapsible } from "radix-ui";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { NoteKind } from "../components/note-type-icon";
import { listNoteTypes, noteTypeOf, type NoteType } from "../lib/note-types";
import { WikitextPreview } from "../tiddly-editor/wikitext/WikitextPreview";
import {
  collectAllTags,
  filterNoteSummaries,
  listAllNoteSummaries,
  mostUsedTags,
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
  };
};

type AllTiddlerFields = { text?: unknown; type?: unknown; [key: string]: unknown };
type AllBridge = { tw_get_tiddler: (title: string) => Promise<AllTiddlerFields> };

declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: Partial<AllBridge> };

const SHORT_TAG_COUNT = 8;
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

interface AllListRowProps {
  note: AllNoteSummary;
  kind?: NoteType;
  navigate: (title: string) => void;
}

function AllListRow({ note, kind, navigate }: AllListRowProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState<NoteBody | null>(null);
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
    <Collapsible.Root open={open} onOpenChange={setOpen} className="rounded-md border border-border bg-card">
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
  const [query, setQuery] = useState("");
  const [activeTags, setActiveTags] = useState<string[]>([]);
  const [sort, setSort] = useState<AllSort>("changed");
  const [showAllTags, setShowAllTags] = useState(false);

  useEffect(() => {
    const syncerTitles = Object.keys($tw.syncer?.tiddlerInfo ?? {});
    setNotes(listAllNoteSummaries($tw.wiki, syncerTitles));
    // `version` is a re-scan trigger only; the effect always reads the latest wiki state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  const allTags = useMemo(() => collectAllTags(notes), [notes]);
  const topTags = useMemo(() => new Set(mostUsedTags(notes, SHORT_TAG_COUNT)), [notes]);
  const shownTags = showAllTags ? allTags : allTags.filter((tag) => topTags.has(tag) || activeTags.includes(tag));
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
    <section className="mx-auto w-full max-w-[900px] bg-transparent p-4">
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
