import { useCallback, useEffect, useState, type ReactElement } from "react";
import { ArrowLeft, Eye, History as HistoryIcon, RotateCcw } from "lucide-react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";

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

export const loadHistoryVersionFields = async (
  title: string,
  versionId: number,
): Promise<HistoryTiddlerFields> => {
  const bridge = requireHistoryBridge();
  return bridge.history_get_version(title, versionId);
};

/**
 * Restores `title` to `versionId` through the bridge (which re-saves through the normal
 * save path server-side, so the restore itself becomes a new history entry) and then pulls
 * the resulting fields back into the in-memory `$tw.wiki` so the wiki reflects it immediately
 * instead of waiting on the syncer's next poll.
 */
export const restoreHistoryVersion = async (title: string, versionId: number): Promise<void> => {
  const bridge = requireHistoryBridge();
  await bridge.history_restore_version(title, versionId);
  const fetched = await bridge.tw_get_tiddler(title);
  const existing = $tw.wiki.getTiddler(title);
  $tw.wiki.addTiddler(new $tw.Tiddler({ title }, existing, fetched));
};

const historyErrorMessage = (prefix: string, error: unknown): string => {
  if (error instanceof Error && error.message) return `${prefix}: ${error.message}`;
  return `${prefix}: ${String(error)}`;
};

/** TW timestamps are UTC `YYYYMMDDHHmmssmmm`; parse to a real `Date` for display. */
export function parseTwTimestamp(value: string): Date | null {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{3})$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, ms] = match;
  return new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second), Number(ms)),
  );
}

export function formatSnapshotTimestamp(snapshotAt: string): string {
  const parsed = parseTwTimestamp(snapshotAt);
  if (!parsed) return snapshotAt;
  return parsed.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface HistoryPanelProps {
  title: string;
  onRestored?: () => void;
}

type HistoryView = "list" | "preview";

export function HistoryPanel({ title, onRestored }: HistoryPanelProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<HistoryView>("list");
  const [versions, setVersions] = useState<HistoryVersionLite[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<number | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoredId, setRestoredId] = useState<number | null>(null);

  const [previewVersion, setPreviewVersion] = useState<HistoryVersionLite | null>(null);
  const [previewFields, setPreviewFields] = useState<HistoryTiddlerFields | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoadError(null);
    try {
      const loaded = await loadHistoryVersions(title);
      setVersions(loaded);
    } catch (error) {
      setLoadError(historyErrorMessage("Failed to load history", error));
    }
  }, [title]);

  useEffect(() => {
    if (!open) return;
    setView("list");
    setVersions(null);
    setRestoredId(null);
    setRestoreError(null);
    setPreviewVersion(null);
    setPreviewFields(null);
    setPreviewError(null);
    void refresh();
  }, [open, refresh]);

  const openPreview = async (version: HistoryVersionLite) => {
    setView("preview");
    setPreviewVersion(version);
    setPreviewFields(null);
    setPreviewError(null);
    try {
      const fields = await loadHistoryVersionFields(title, version.id);
      setPreviewFields(fields);
    } catch (error) {
      setPreviewError(historyErrorMessage("Failed to load version", error));
    }
  };

  const backToList = () => {
    setView("list");
    setPreviewVersion(null);
    setPreviewFields(null);
    setPreviewError(null);
  };

  const handleRestore = async (versionId: number) => {
    setRestoringId(versionId);
    setRestoreError(null);
    try {
      await restoreHistoryVersion(title, versionId);
      setRestoredId(versionId);
      onRestored?.();
      await refresh();
      setView("list");
    } catch (error) {
      setRestoreError(historyErrorMessage("Failed to restore version", error));
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        type="button"
        variant="ghost"
        aria-label="Version history"
        title="Version history"
        className="tc-btn-invisible !border-0 !bg-transparent !shadow-none"
        onClick={() => setOpen(true)}
      >
        <HistoryIcon className="size-4" aria-hidden="true" />
      </Button>
      <DialogContent>
        <DialogHeader>
          {view === "preview" ? (
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" aria-label="Back to versions" onClick={backToList}>
                <ArrowLeft className="size-4" aria-hidden="true" />
              </Button>
              <DialogTitle>
                Preview · {title}
                {previewVersion && ` · ${formatSnapshotTimestamp(previewVersion.snapshotAt)}`}
              </DialogTitle>
            </div>
          ) : (
            <DialogTitle>Version history · {title}</DialogTitle>
          )}
        </DialogHeader>
        <DialogBody>
          {view === "list" && (
            <>
              {loadError && <p className="text-sm text-destructive">{loadError}</p>}
              {restoreError && <p className="text-sm text-destructive">{restoreError}</p>}
              {!loadError && versions === null && <p className="text-sm text-muted-foreground">Loading versions…</p>}
              {versions !== null && versions.length === 0 && (
                <p className="text-sm text-muted-foreground">No saved versions yet.</p>
              )}
              {versions !== null && versions.length > 0 && (
                <ul className="flex flex-col gap-2">
                  {versions.map((version) => (
                    <li
                      key={version.id}
                      className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2"
                    >
                      <div className="flex min-w-0 flex-col">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium">{formatSnapshotTimestamp(version.snapshotAt)}</span>
                          <Badge className={version.changeType === "delete" ? "bg-destructive/10 text-destructive" : undefined}>
                            {version.changeType === "delete" ? "Deleted" : "Saved"}
                          </Badge>
                        </div>
                        {version.revision !== null && (
                          <span className="text-xs text-muted-foreground">Revision {version.revision}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <Button type="button" variant="ghost" onClick={() => openPreview(version)}>
                          <Eye className="size-4" aria-hidden="true" />
                          Preview
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={restoringId === version.id}
                          onClick={() => handleRestore(version.id)}
                        >
                          <RotateCcw className="size-4" aria-hidden="true" />
                          {restoredId === version.id ? "Restored" : restoringId === version.id ? "Restoring…" : "Restore"}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {view === "preview" && (
            <div className="flex flex-col gap-3">
              {previewError && <p className="text-sm text-destructive">{previewError}</p>}
              {restoreError && <p className="text-sm text-destructive">{restoreError}</p>}
              {!previewError && previewFields === null && (
                <p className="text-sm text-muted-foreground">Loading version…</p>
              )}
              {previewFields !== null && (
                <>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <dt>Type</dt>
                    <dd>{previewFields.type ?? "—"}</dd>
                    <dt>Tags</dt>
                    <dd>{previewFields.tags || "—"}</dd>
                  </dl>
                  <pre className="max-h-[40vh] overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-3 text-sm">
                    {previewFields.text || "(empty)"}
                  </pre>
                </>
              )}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          {view === "preview" && previewVersion && (
            <Button
              type="button"
              variant="ghost"
              disabled={restoringId === previewVersion.id}
              onClick={() => handleRestore(previewVersion.id)}
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              {restoredId === previewVersion.id
                ? "Restored"
                : restoringId === previewVersion.id
                  ? "Restoring…"
                  : "Restore this version"}
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
