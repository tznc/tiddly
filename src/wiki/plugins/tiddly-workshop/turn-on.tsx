import { type ReactElement, useState } from "react";
import { Button } from "../components/ui/button";
import type { Draft, DraftStatus } from "./drafts";

const LABELS: Record<Exclude<DraftStatus, "on">, string> = {
  draft: "Turn on",
  review: "Turn on",
  off: "Turn on",
  edited: "Update",
};

/** Saves the draft as a plugin and asks the user to review it. It runs with their notes only after that. */
export const TurnOn = ({
  draft,
  status,
  working,
  turnOn,
}: {
  draft: Draft;
  status: (draft: Draft) => DraftStatus;
  /** Whether the code compiles. */
  working: boolean;
  turnOn: (draft: Draft) => Promise<void>;
}): ReactElement => {
  const [error, setError] = useState<string | null>(null);
  const current = status(draft);
  if (current === "on") return <span className="px-2 text-sm text-success">On</span>;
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
        {LABELS[current]}
      </Button>
    </>
  );
};
