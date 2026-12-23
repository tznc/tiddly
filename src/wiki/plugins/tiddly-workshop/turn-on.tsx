import { type ReactElement, useState } from "react";
import { Button } from "../components/ui/button";
import type { Draft, DraftStatus } from "./drafts";

const BUTTON_LABELS: Record<Exclude<DraftStatus, "on">, string> = {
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
};

const isSavedOnly = (status: DraftStatus, canTurnOn: boolean) =>
  !canTurnOn && (status === "review" || status === "off");

/** How the workshop names a plugin's status. */
export const statusLabel = (status: DraftStatus, canTurnOn: boolean) =>
  isSavedOnly(status, canTurnOn) ? "Saved, off" : STATUS_LABELS[status];

/** Saves the draft as a plugin and asks the user to review it. It runs with their notes only after that. */
export const TurnOn = ({
  draft,
  status,
  canTurnOn,
  working,
  turnOn,
}: {
  draft: Draft;
  status: (draft: Draft) => DraftStatus;
  /** False on the web, which can only save the plugin. */
  canTurnOn: boolean;
  /** Whether the code compiles. */
  working: boolean;
  turnOn: (draft: Draft) => Promise<void>;
}): ReactElement => {
  const [error, setError] = useState<string | null>(null);
  const current = status(draft);
  if (current === "on") return <span className="px-2 text-sm text-success">On</span>;
  if (isSavedOnly(current, canTurnOn)) {
    return <span className="px-2 text-sm text-muted-foreground">{statusLabel(current, canTurnOn)}</span>;
  }
  return (
    <>
      {error && (
        <span role="alert" className="text-sm text-destructive">
          {error}
        </span>
      )}
      <Button
        disabled={!working}
        onClick={() => {
          setError(null);
          turnOn(draft).catch((reason) => setError(String((reason as Error)?.message ?? reason)));
        }}
      >
        {!canTurnOn && current === "draft" ? "Save plugin" : BUTTON_LABELS[current]}
      </Button>
    </>
  );
};
