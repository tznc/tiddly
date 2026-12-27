import { useEffect, useState, type ReactElement } from "react";

import type { CollabMember, HistoryActivityEntry } from "../../../lib/api";
import { formatSnapshotTimestamp } from "../tiddly-history/history";

type ActivityBridge = {
  collab_members?: () => Promise<CollabMember[]>;
  history_recent_activity?: (limit: number) => Promise<HistoryActivityEntry[]>;
};
declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: ActivityBridge };

/** Versions to read; runs of saves fold into far fewer rows. */
const READ_LIMIT = 200;
const SHOW_ROWS = 30;

/** Consecutive versions of one tiddler by one person, of one kind, as one row. */
const fold = (entries: HistoryActivityEntry[]) =>
  entries.filter((entry, i) => {
    const prev = entries[i - 1];
    return !prev || prev.title !== entry.title || prev.author !== entry.author || prev.changeType !== entry.changeType;
  });

/** Recent changes across the wiki, from version history, by member. */
export function ActivityFeed({ onOpen }: { onOpen: (title: string) => void }): ReactElement {
  const [rows, setRows] = useState<HistoryActivityEntry[] | null>(null);
  const [members, setMembers] = useState<Map<string, CollabMember>>(new Map());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const bridge = window.__TW_TAURI_BRIDGE__;
    let live = true;
    Promise.all([bridge?.history_recent_activity?.(READ_LIMIT) ?? [], bridge?.collab_members?.().catch(() => []) ?? []])
      .then(([activity, list]) => {
        if (!live) return;
        setRows(fold(activity).slice(0, SHOW_ROWS));
        setMembers(new Map(list.map((m) => [m.userId, m])));
      })
      .catch((reason) => live && setError(String(reason)));
    return () => {
      live = false;
    };
  }, []);

  if (error)
    return (
      <p role="alert" className="text-destructive text-sm">
        {error}
      </p>
    );
  if (rows === null) return <p className="text-muted-foreground text-sm">Loading activity…</p>;
  if (rows.length === 0) return <p className="text-muted-foreground text-sm">No changes yet.</p>;

  const who = (author: string | null) => {
    const member = author ? members.get(author) : undefined;
    if (!author || member?.isMe) return "You";
    return member?.displayName ?? "A former member";
  };
  return (
    <ul className="flex max-h-80 flex-col divide-y overflow-y-auto rounded-md border text-sm">
      {rows.map((row) => (
        <li key={row.id} className="flex items-baseline justify-between gap-3 px-3 py-2">
          <span className="min-w-0 truncate">
            {row.changeType === "outside" ? "Changed outside Tiddly:" : who(row.author)}{" "}
            {row.changeType === "delete" && "deleted "}
            {row.changeType === "save" && "edited "}
            {row.changeType === "delete" ? (
              <span className="font-medium">{row.title}</span>
            ) : (
              <button
                type="button"
                className="cursor-pointer font-medium underline-offset-2 hover:underline"
                onClick={() => onOpen(row.title)}
              >
                {row.title}
              </button>
            )}
          </span>
          <span className="text-muted-foreground shrink-0 text-xs">· {formatSnapshotTimestamp(row.snapshotAt)}</span>
        </li>
      ))}
    </ul>
  );
}
