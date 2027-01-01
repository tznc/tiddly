import { type ReactElement, useEffect, useState } from "react";
import { Button } from "../components/ui/button";
import type { Draft, DraftStatus } from "./drafts";

const BUTTON_LABELS: Record<Exclude<DraftStatus, "on" | "kit">, string> = {
  draft: "Turn on",
  review: "Turn on",
  off: "Turn on",
  edited: "Update",
};

const STATUS_LABELS: Record<DraftStatus, string> = {
  draft: "Draft",
  review: "Needs review",
  off: "Off",
  edited: "Needs update",
  on: "On",
  kit: "Needs UI kit",
};

/** How the workshop names a plugin's status. */
export const statusLabel = (status: DraftStatus) => STATUS_LABELS[status];

/** Saves the draft as a plugin and asks the user to review it. It runs with their notes only after that. */
export const TurnOn = ({
  draft,
  status,
  ready,
  reason,
  turnOn,
}: {
  draft: Draft;
  status: (draft: Draft) => DraftStatus;
  /** Whether the draft can run in the wiki as it is now. */
  ready: boolean;
  /** Why it cannot, unless the page already says so. */
  reason?: string | null;
  turnOn: (draft: Draft) => Promise<unknown>;
}): ReactElement => {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [draft]);
  const current = status(draft);
  if (current === "on") return <span className="px-2 text-sm text-success">On</span>;
  if (current === "kit") return <span className="text-sm text-muted-foreground">{reason ?? statusLabel("kit")}</span>;
  return (
    <>
      {error && (
        <span role="alert" className="text-sm text-destructive">
          {error}
        </span>
      )}
      {!error && reason && <span className="text-sm text-muted-foreground">{reason}</span>}
      <Button
        disabled={!ready}
        onClick={() => {
          setError(null);
          turnOn(draft).catch((reason) => setError(String((reason as Error)?.message ?? reason)));
        }}
      >
        {BUTTON_LABELS[current]}
      </Button>
    </>
  );
};
