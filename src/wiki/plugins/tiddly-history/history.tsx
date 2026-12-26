import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Check, History as HistoryIcon, RotateCcw } from "lucide-react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../components/ui/dialog";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { PreviewHost, WikitextPreview } from "../tiddly-editor/wikitext/WikitextPreview";
import { useIsPhone } from "../hooks/use-mobile";
import { TEXT_STYLES } from "../lib/text-styles";
import { isMarkdownTiddlerType } from "../shared-utils";
import { buildChangeBlocks, summarizeChange, tagChanges, type ChangeBlock, type CharDiffToken } from "./diff";

export type HistoryChangeType = "save" | "delete";

export interface HistoryVersionLite {
  id: number;
  changeType: HistoryChangeType;
  snapshotAt: string;
  revision: string | null;
}

type HistoryTiddlerFields = Record<string, string>;

type HistoryBridge = {
  history_list_versions: (title: string) => Promise<HistoryVersionLite[]>;
  history_get_version: (title: string, versionId: number) => Promise<HistoryTiddlerFields>;
  history_restore_version: (title: string, versionId: number) => Promise<{ revision: string }>;
  tw_get_tiddler: (title: string) => Promise<HistoryTiddlerFields>;
};

declare const $tw: {
  Tiddler: new (...args: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
  };
};

declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: Partial<HistoryBridge> };

const BRIDGE_MISSING_ERROR = "History bridge is unavailable: window.__TW_TAURI_BRIDGE__ is missing.";
const LIST_MISSING_ERROR = "History bridge is unavailable: history_list_versions API is missing.";
const GET_MISSING_ERROR = "History bridge is unavailable: history_get_version API is missing.";
const RESTORE_MISSING_ERROR = "History bridge is unavailable: history_restore_version API is missing.";
const TW_GET_TIDDLER_MISSING_ERROR = "History bridge is unavailable: tw_get_tiddler API is missing.";

export function requireHistoryBridge(): HistoryBridge {
  const bridge = window.__TW_TAURI_BRIDGE__;
  if (!bridge) throw new Error(BRIDGE_MISSING_ERROR);
  if (typeof bridge.history_list_versions !== "function") throw new Error(LIST_MISSING_ERROR);
  if (typeof bridge.history_get_version !== "function") throw new Error(GET_MISSING_ERROR);
  if (typeof bridge.history_restore_version !== "function") throw new Error(RESTORE_MISSING_ERROR);
  if (typeof bridge.tw_get_tiddler !== "function") throw new Error(TW_GET_TIDDLER_MISSING_ERROR);
  return bridge as HistoryBridge;
}

export const loadHistoryVersions = async (title: string): Promise<HistoryVersionLite[]> => {
  const bridge = requireHistoryBridge();
  return bridge.history_list_versions(title);
};

export const loadHistoryVersionFields = async (title: string, versionId: number): Promise<HistoryTiddlerFields> => {
  const bridge = requireHistoryBridge();
  return bridge.history_get_version(title, versionId);
};

/**
 * Restores `title` to `versionId` through the bridge (which re-saves through the normal
 * save path server-side, so the restore itself becomes a new history entry) and then pulls
 * the resulting fields back into the in-memory `$tw.wiki` so the wiki reflects it immediately
 * instead of waiting on the syncer's next poll. False means that the restore was saved but the
 * note on screen could not be updated.
 */
export const restoreHistoryVersion = async (title: string, versionId: number): Promise<boolean> => {
  const bridge = requireHistoryBridge();
  await bridge.history_restore_version(title, versionId);
  try {
    const fetched = await bridge.tw_get_tiddler(title);
    const existing = $tw.wiki.getTiddler(title);
    $tw.wiki.addTiddler(new $tw.Tiddler({ title }, existing, fetched));
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
};

const VERSION_ERROR = "Could not load this version. Pick it again or choose another.";
const RESTORE_ERROR = "Could not restore this version. Try again.";
const STALE_NOTE_ERROR = "Restored, but the note on screen is out of date. Reload Tiddly to see it.";

/** TW timestamps are UTC `YYYYMMDDHHmmssmmm`; parse to a real `Date` for display. */
export function parseTwTimestamp(value: string): Date | null {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{3})$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, ms] = match;
  return new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second), Number(ms)),
  );
}

export function formatSnapshotTimestamp(snapshotAt: string, seconds = false): string {
  const parsed = parseTwTimestamp(snapshotAt);
  if (!parsed) return snapshotAt;
  return parsed.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: seconds ? "2-digit" : undefined,
  });
}

interface HistoryPanelProps {
  title: string;
  onRestored?: () => void;
}

type DetailTab = "preview" | "diff";

const changeLabel = (version: HistoryVersionLite): string => (version.changeType === "delete" ? "Deleted" : "Saved");

/** On a phone the dialog is a sheet from the bottom, clear of the home indicator. */
const SHEET_CLASSES =
  "top-auto bottom-0 h-[92dvh] max-h-[92dvh] max-w-full rounded-t-xl rounded-b-none border-x-0 border-b-0 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom-10";

/** A rendered Markdown version looks like the note: Tailwind's reset would leave it all plain text. */
const MARKDOWN_CLASSES = `tiddly-history-markdown max-w-none text-sm ${TEXT_STYLES} [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:bg-foreground/3 [&_th]:px-2 [&_th]:py-1 [&_pre]:border [&_pre]:border-border [&_pre]:rounded-md [&_pre]:p-2 [&_pre]:whitespace-pre-wrap [&_pre]:break-words [&_p]:my-2`;

/** A version whose text is data has no words to compare, only something to look at. */
const isViewOnly = (type = ""): boolean =>
  type.startsWith("image/") || type === "application/pdf" || type === "application/vnd.excalidraw+json";

/** Renders `text` rich (rendered markdown) only when the version is genuinely markdown-typed;
 * code/HTML/wikitext/untyped content always shows as raw text, per `isMarkdownTiddlerType`. */
function VersionContent({ fields }: { fields: HistoryTiddlerFields }): ReactElement {
  const { type = "", text = "" } = fields;
  if (type.startsWith("image/")) {
    // SVG is stored as its source, other pictures as base64. A linked picture has only its address.
    const data = type === "image/svg+xml" ? `,${encodeURIComponent(text)}` : `;base64,${text}`;
    const src = fields._canonical_uri || `data:${type}${data}`;
    return <img src={src} alt="Picture in this version" className="mx-auto max-w-full" />;
  }
  if (isViewOnly(type)) {
    const kind = type === "application/pdf" ? "PDF" : "drawing";
    return <p className="text-sm text-muted-foreground">This is a {kind}. Restore this version to see it.</p>;
  }
  if (isMarkdownTiddlerType(fields)) {
    return <WikitextPreview type="text/x-markdown" text={fields.text ?? ""} className={MARKDOWN_CLASSES} />;
  }
  return <pre className="whitespace-pre-wrap font-mono text-sm">{fields.text || "(empty)"}</pre>;
}

/** Inline word-level highlight for a single changed line or paragraph: unchanged words plain,
 * removed words struck through in red, added words tinted green -- shows
 * what changed within it, as opposed to the whole-block coloring below. */
function CharDiffSpans({ tokens }: { tokens: CharDiffToken[] }): ReactElement {
  return (
    <>
      {tokens.map((token, index) => {
        if (token.op === "equal") return <span key={index}>{token.text}</span>;
        if (token.op === "delete") {
          return (
            <del key={index} data-changed className="bg-destructive/20 text-foreground line-through decoration-2">
              {token.text}
            </del>
          );
        }
        return (
          <ins key={index} data-changed className="bg-success/20 text-foreground underline">
            {token.text}
          </ins>
        );
      })}
    </>
  );
}

const BLOCK_STYLES: Record<ChangeBlock["kind"], string> = {
  context: "border-transparent",
  added: "border-success/30 bg-success/10",
  removed: "border-destructive/30 bg-destructive/10",
  modified: "border-border bg-muted/30",
};

const BLOCK_SIGNS = { added: ["+", "Added:"], removed: ["\u2212", "Removed:"] } as const;

/** Full-document, block-level diff for markdown: all the text is shown (nothing omitted).
 * Untouched and wholly added/removed blocks render as rich text (not raw markdown syntax),
 * tinted and signed +/−; a paragraph edited in place renders once with its changed words highlighted,
 * and a changed code block, list or table shows its source lines. */
function MarkdownChangeBlocks({ blocks }: { blocks: ChangeBlock[] }): ReactElement {
  return (
    <div className="flex flex-col gap-1.5">
      {blocks.map((block, index) => {
        const box = `rounded-md border px-2 py-1 ${BLOCK_STYLES[block.kind]}`;
        if (block.kind === "modified") {
          return (
            <div key={index} className={box}>
              {block.lines ? (
                <RawChangeBlocks blocks={block.lines} />
              ) : (
                <p className="whitespace-pre-wrap text-sm leading-relaxed">
                  <CharDiffSpans tokens={block.chars} />
                </p>
              )}
            </div>
          );
        }
        if (block.kind === "context") {
          return (
            <div key={index} className={box}>
              <WikitextPreview type="text/x-markdown" text={block.text} className={MARKDOWN_CLASSES} />
            </div>
          );
        }
        const [sign, label] = BLOCK_SIGNS[block.kind];
        const struck = block.kind === "removed" ? "line-through" : "";
        return (
          <div key={index} data-changed className={`${box} flex gap-2`}>
            <span aria-hidden="true" className="font-mono text-sm leading-relaxed select-none">
              {sign}
            </span>
            <span className="sr-only">{label}</span>
            <div className={`min-w-0 flex-1 ${struck}`}>
              <WikitextPreview
                type="text/x-markdown"
                text={block.text}
                className={`${MARKDOWN_CLASSES} [&_.markdown>:first-child]:mt-0 [&_.markdown>:last-child]:mb-0`}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

const RAW_LINE_BG: Record<"added" | "removed", string> = {
  added: "bg-success/10",
  removed: "bg-destructive/10",
};
const RAW_LINE_PREFIX: Record<"added" | "removed", string> = { added: "+", removed: "-" };

/** Full-document, line-by-line raw diff for anything not detected as markdown (code, HTML,
 * wikitext, snippets): every line shown, with a per-line +/- highlight for whole added/removed
 * lines and inline word-level highlighting for a line that was edited in place. */
function RawChangeBlocks({ blocks }: { blocks: ChangeBlock[] }): ReactElement {
  return (
    <pre className="whitespace-pre-wrap font-mono text-xs leading-5">
      {blocks.map((block, index) => {
        if (block.kind === "modified") {
          return (
            <div key={index}>
              <CharDiffSpans tokens={block.chars} />
            </div>
          );
        }
        if (block.kind === "context") {
          return (
            <div key={index} className="text-muted-foreground">
              {block.text}
            </div>
          );
        }
        const prefix = RAW_LINE_PREFIX[block.kind];
        return (
          <div key={index} data-changed className={RAW_LINE_BG[block.kind]}>
            {block.text.split("\n").map((line, lineIndex) => (
              <div key={lineIndex}>
                {prefix} {line}
              </div>
            ))}
          </div>
        );
      })}
    </pre>
  );
}

export function HistoryPanel({ title, onRestored }: HistoryPanelProps): ReactElement {
  const [open, setOpen] = useState(false);
  const phone = useIsPhone();
  // After a link, the focus must not go back: that would scroll away from the note that opened.
  const leftByLink = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const host = useContext(PreviewHost);
  const closingHost = useMemo(
    () =>
      host && {
        getVariable: (name: string) => host.getVariable(name),
        dispatchEvent: (event: Record<string, unknown>) => {
          // The note that a link opens would be behind this dialog. A Ctrl-click opens it without going there.
          if (event.type === "tm-navigate" && !event.navigateSuppressNavigation) {
            leftByLink.current = true;
            setOpen(false);
          }
          return host.dispatchEvent(event);
        },
      },
    [host],
  );
  const [versions, setVersions] = useState<HistoryVersionLite[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [restoringId, setRestoringId] = useState<number | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoredId, setRestoredId] = useState<number | null>(null);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [tab, setTab] = useState<DetailTab>("preview");
  // Every listed version, at most 10: each row says how it differs from the one before it.
  const [loaded, setLoaded] = useState<Record<number, HistoryTiddlerFields | Error>>({});
  const previewBox = useRef<HTMLDivElement>(null);
  const versionList = useRef<HTMLUListElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);

  const refresh = useCallback(async () => {
    setLoadFailed(false);
    try {
      const loaded = await loadHistoryVersions(title);
      setVersions(loaded);
      return loaded;
    } catch (error) {
      console.error(error);
      setLoadFailed(true);
      return null;
    }
  }, [title]);

  const showNewest = useCallback(() => {
    void refresh().then((loaded) => {
      if (loaded && loaded.length > 0) setSelectedId(loaded[0].id);
    });
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    setVersions(null);
    setRestoredId(null);
    setRestoreError(null);
    setSelectedId(null);
    setLoaded({});
    setTab("preview");
    showNewest();
  }, [open, showNewest]);

  const selectedIndex = versions?.findIndex((version) => version.id === selectedId) ?? -1;
  const selectedVersion = selectedIndex >= 0 ? (versions as HistoryVersionLite[])[selectedIndex] : null;
  const previousVersion = versions && selectedIndex >= 0 ? (versions[selectedIndex + 1] ?? null) : null;

  const load = useCallback(
    (id: number) => {
      const keep = (value: HistoryTiddlerFields | Error) => setLoaded((all) => ({ ...all, [id]: value }));
      // By id, so an answer that comes late cannot land on another version.
      void loadHistoryVersionFields(title, id).then(keep, (error: unknown) => {
        console.error(error);
        keep(new Error(VERSION_ERROR));
      });
    },
    [title],
  );

  useEffect(() => {
    if (!open) return;
    for (const { id } of versions ?? []) load(id);
  }, [open, load, versions]);

  const pick = (id: number) => {
    setSelectedId(id);
    setRestoreError(null);
    if (loaded[id] instanceof Error) {
      setLoaded(({ [id]: _failed, ...rest }) => rest);
      load(id);
    }
  };

  const fieldsOf = (version: HistoryVersionLite | null | undefined): HistoryTiddlerFields | null => {
    const value = version ? loaded[version.id] : undefined;
    return value && !(value instanceof Error) ? (value as HistoryTiddlerFields) : null;
  };
  const selected = selectedVersion ? loaded[selectedVersion.id] : undefined;
  const detailError = selected instanceof Error ? selected.message : null;
  const selectedFields = fieldsOf(selectedVersion);
  const viewOnly = isViewOnly(selectedFields?.type);
  const shownTab = viewOnly ? "preview" : tab;
  // If the earlier version cannot load, Changes shows everything as added.
  const previousFields = fieldsOf(previousVersion);
  const compared = !previousVersion || loaded[previousVersion.id] !== undefined;

  const changeBlocks = useMemo(() => {
    if (!selectedFields || !compared) return null;
    const markdown = isMarkdownTiddlerType(selectedFields);
    return buildChangeBlocks(previousFields?.text ?? "", selectedFields.text ?? "", markdown);
  }, [compared, previousFields, selectedFields]);

  const unchanged = previousFields && changeBlocks?.every((block) => block.kind === "context");
  const tags = unchanged ? tagChanges(previousFields.tags, selectedFields?.tags) : null;

  const summaries = useMemo(
    () =>
      versions?.map((version, index) => {
        if (version.changeType === "delete") return null;
        const older = versions[index + 1];
        if (!older) return "Earliest saved version";
        const [before, after] = [loaded[older.id], loaded[version.id]];
        if (!before || !after || before instanceof Error || after instanceof Error) return null;
        const [was, is] = [before, after] as HistoryTiddlerFields[];
        return summarizeChange(was, is, isMarkdownTiddlerType(is));
      }) ?? [],
    [loaded, versions],
  );

  const minutes = versions?.map((version) => formatSnapshotTimestamp(version.snapshotAt)) ?? [];
  const times = minutes.map((minute, index) =>
    minutes.indexOf(minute) === minutes.lastIndexOf(minute)
      ? minute
      : formatSnapshotTimestamp((versions as HistoryVersionLite[])[index].snapshotAt, true),
  );

  // A change far down a long note would be out of view. Only the preview box scrolls.
  useEffect(() => {
    const box = previewBox.current;
    const change = shownTab === "diff" ? box?.querySelector("[data-changed]") : null;
    if (!box || !change) return;
    const frame = box.getBoundingClientRect();
    const mark = change.getBoundingClientRect();
    if (mark.top < frame.top || mark.bottom > frame.bottom) box.scrollTop += mark.top - frame.top - 32;
  }, [shownTab, changeBlocks]);

  // A button that is busy drops the focus. Give it back: to Restore if it can be pressed, else to the version.
  useEffect(() => {
    if (restoringId !== null || !refocus.current) return;
    refocus.current = false;
    const box = content.current;
    (
      box?.querySelector<HTMLElement>("[data-restore]:enabled") ??
      box?.querySelector<HTMLElement>('[aria-current="true"], select')
    )?.focus();
  }, [restoringId]);

  const handleRestore = async (versionId: number) => {
    setRestoringId(versionId);
    setRestoreError(null);
    try {
      const shown = await restoreHistoryVersion(title, versionId);
      if (!shown) setRestoreError(STALE_NOTE_ERROR);
      setRestoredId(versionId);
      onRestored?.();
      const latest = await refresh();
      const newest = latest?.[0]?.id;
      // Only 10 versions are kept: restoring the oldest drops it, so show the new save that holds its text.
      if (newest !== undefined && !latest?.some((version) => version.id === versionId)) {
        setLoaded((all) => ({ ...all, [newest]: all[versionId] }));
        setSelectedId(newest);
        setRestoredId(newest);
        if (versionList.current) versionList.current.scrollTop = 0;
      }
    } catch (error) {
      console.error(error);
      setRestoreError(RESTORE_ERROR);
    } finally {
      refocus.current = true;
      setRestoringId(null);
    }
  };

  const restoreAlert = restoreError && (
    <p role="alert" className="shrink-0 text-sm text-destructive">
      {restoreError}
    </p>
  );

  const restoreButton = selectedVersion && (
    <Button
      data-restore
      type="button"
      variant="ghost"
      className={phone ? "flex-1 justify-center" : undefined}
      disabled={restoringId === selectedVersion.id || restoredId === selectedVersion.id}
      onClick={() => handleRestore(selectedVersion.id)}
    >
      {restoredId === selectedVersion.id ? <Check aria-hidden="true" /> : <RotateCcw aria-hidden="true" />}
      {restoredId === selectedVersion.id
        ? "Restored"
        : restoringId === selectedVersion.id
          ? "Restoring…"
          : "Restore this version"}
    </Button>
  );

  const detail = selectedVersion && (
    <>
      {!(phone && viewOnly) && (
        <div className={`flex shrink-0 items-center gap-2 ${viewOnly ? "justify-end" : "justify-between"}`}>
          {!viewOnly && (
            <Tabs>
              <TabsTrigger type="button" active={tab === "preview"} onClick={() => setTab("preview")}>
                Preview
              </TabsTrigger>
              <TabsTrigger type="button" active={tab === "diff"} onClick={() => setTab("diff")}>
                Changes
              </TabsTrigger>
            </Tabs>
          )}
          {!phone && restoreButton}
        </div>
      )}
      {!phone && restoreAlert}
      {selectedFields && (
        <dl className="flex shrink-0 gap-x-4 text-xs text-muted-foreground">
          <div className="flex gap-1">
            <dt>Type</dt>
            <dd>{selectedFields.type || "—"}</dd>
          </div>
          <div className="flex gap-1">
            <dt>Tags</dt>
            <dd>{selectedFields.tags || "—"}</dd>
          </div>
        </dl>
      )}
      <PreviewHost.Provider value={closingHost}>
        <div
          key={`${selectedId} ${tab}`}
          ref={previewBox}
          className="min-h-0 flex-1 overflow-y-auto rounded-md border border-border bg-muted/20 p-3"
        >
          {detailError && (
            <p role="alert" className="text-sm text-destructive">
              {detailError}
            </p>
          )}
          {!detailError && !selectedFields && <p className="text-sm text-muted-foreground">Loading version…</p>}
          {selectedFields && shownTab === "preview" && <VersionContent fields={selectedFields} />}
          {selectedFields && shownTab === "diff" && !changeBlocks && (
            <p className="text-sm text-muted-foreground">Loading version…</p>
          )}
          {selectedFields && shownTab === "diff" && changeBlocks && (
            <>
              {!previousVersion && (
                <p className="mb-2 text-xs text-muted-foreground">
                  Earliest saved version — showing full content as added.
                </p>
              )}
              {tags && (
                <div className="mb-2 text-xs wrap-break-word text-muted-foreground">
                  <p>No text changes from the version before.</p>
                  {tags.added.length > 0 && <p>Tags added: {tags.added.join(", ")}</p>}
                  {tags.removed.length > 0 && <p>Tags removed: {tags.removed.join(", ")}</p>}
                </div>
              )}
              {isMarkdownTiddlerType(selectedFields) ? (
                <MarkdownChangeBlocks blocks={changeBlocks} />
              ) : (
                <RawChangeBlocks blocks={changeBlocks} />
              )}
            </>
          )}
        </div>
      </PreviewHost.Provider>
      {phone && restoreAlert}
    </>
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          ref={trigger}
          type="button"
          variant="ghost"
          aria-label="Version history"
          title="Version history"
          className="tc-btn-invisible !border-0 !bg-transparent !shadow-none"
        >
          <HistoryIcon aria-hidden="true" />
        </Button>
      </DialogTrigger>
      <DialogContent
        ref={content}
        className={phone ? SHEET_CLASSES : "sm:max-w-4xl"}
        onCloseAutoFocus={(event) => {
          // In a note's More menu the button is hidden with the menu by now, so "more" takes the focus.
          const more = trigger.current
            ?.closest(".tiddly-note-menu")
            ?.closest(".tc-tiddler-frame")
            ?.querySelector<HTMLElement>('[aria-haspopup="menu"]');
          if (leftByLink.current || more) event.preventDefault();
          if (!leftByLink.current) more?.focus({ preventScroll: true });
          leftByLink.current = false;
        }}
      >
        <DialogHeader className="mb-4">
          <DialogTitle>Version history · {title}</DialogTitle>
        </DialogHeader>
        <DialogBody className={phone ? "-m-1 flex flex-col gap-2 p-1" : undefined}>
          {loadFailed && (
            <div className="mb-2 flex flex-col items-start gap-2">
              <p role="alert" className="text-sm text-destructive">
                Could not load history.
              </p>
              <Button type="button" onClick={showNewest}>
                Try again
              </Button>
            </div>
          )}
          {!loadFailed && versions === null && <p className="text-sm text-muted-foreground">Loading versions…</p>}
          {versions !== null && versions.length === 0 && (
            <p className="text-sm text-muted-foreground">No saved versions yet.</p>
          )}
          {phone && versions !== null && versions.length > 0 && (
            <>
              <div className="shrink-0 *:w-full">
                <NativeSelect
                  aria-label="Version"
                  value={selectedId ?? ""}
                  onChange={(event) => pick(Number(event.target.value))}
                >
                  {versions.map((version, index) => (
                    <NativeSelectOption key={version.id} value={version.id}>
                      {times[index]} · {summaries[index] ?? changeLabel(version)}
                      {restoredId === version.id && " · Restored"}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
              {detail}
            </>
          )}
          {!phone && versions !== null && versions.length > 0 && (
            <div className="flex h-[55vh] min-h-0 gap-4">
              <ul
                ref={versionList}
                className="flex w-56 shrink-0 flex-col gap-1.5 overflow-y-auto pr-1"
                aria-label="Versions"
              >
                {versions.map((version, index) => (
                  <li key={version.id}>
                    <button
                      type="button"
                      aria-current={version.id === selectedId}
                      onClick={() => pick(version.id)}
                      className={`w-full rounded-md border px-3 py-2 text-left ${
                        version.id === selectedId ? "border-primary bg-accent" : "border-border hover:bg-accent/50"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">{times[index]}</span>
                        <Badge
                          className={version.changeType === "delete" ? "bg-destructive/10 text-destructive" : undefined}
                        >
                          {changeLabel(version)}
                        </Badge>
                      </div>
                      {summaries[index] && (
                        <span data-summary className="block truncate text-xs text-muted-foreground">
                          {summaries[index]}
                        </span>
                      )}
                      {restoredId === version.id && (
                        <span className="block text-xs font-medium text-foreground">Restored</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex min-w-0 flex-1 flex-col gap-2 border-l border-border pl-4">
                {!selectedVersion && <p className="text-sm text-muted-foreground">Select a version to preview it.</p>}
                {detail}
              </div>
            </div>
          )}
        </DialogBody>
        <DialogFooter className={phone ? "flex-row" : undefined}>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Close
          </Button>
          {phone && restoreButton}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
