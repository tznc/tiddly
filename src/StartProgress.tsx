import { Progress } from "./components/progress";

/** What the app does as it starts, in order. The bar moves on as each one ends. */
const STEPS = {
  workspace: "Opening your workspace…",
  page: "Loading the wiki…",
  boot: "Starting the wiki…",
  notes: "Loading your notes…",
};

export type StartStep = keyof typeof STEPS;

export function StartProgress({ step }: { step: StartStep }) {
  const steps = Object.keys(STEPS);
  return (
    <div className="grid w-full max-w-60 gap-3 text-sm text-muted-foreground">
      <Progress aria-label="Starting" value={((steps.indexOf(step) + 1) / (steps.length + 1)) * 100} />
      <span>{STEPS[step]}</span>
    </div>
  );
}
