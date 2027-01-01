// What the web app shows in place of the wiki when it cannot open it in this tab.
import { Loader2Icon } from "lucide-react";
import { type ComponentType, type ReactNode, useState, useSyncExternalStore } from "react";
import { Button } from "../components/button";

type Action = { label: string; icon?: ComponentType; run: () => unknown };

export type Problem = { title: string; text: string; action: Action; other?: Action };

let problem: Problem | null = null;
const listeners = new Set<() => void>();

/** Shows `next` in place of the app; `null` brings the app back. */
export const showProblem = (next: Problem | null) => {
  problem = next;
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const StartProblem = ({ title, text, action, other }: Problem) => {
  const [running, setRunning] = useState<Action | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const start = async (chosen: Action) => {
    setRunning(chosen);
    setFailure(null);
    try {
      await chosen.run();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    }
    setRunning(null);
  };

  const button = (choice: Action, variant: "default" | "outline") => (
    <Button
      className="h-11 px-4 max-sm:w-full"
      variant={variant}
      disabled={running !== null}
      onClick={() => start(choice)}
    >
      {running?.label === choice.label ? (
        <Loader2Icon aria-hidden className="animate-spin motion-reduce:hidden" />
      ) : (
        choice.icon && <choice.icon />
      )}
      {choice.label}
    </Button>
  );

  return (
    <main className="grid min-h-dvh place-items-center bg-background p-6 text-foreground">
      <section role="alert" className="w-full max-w-md wrap-anywhere">
        <h1 className="text-2xl font-semibold text-balance">{title}</h1>
        <p className="mt-3 leading-relaxed text-pretty text-muted-foreground">{text}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          {button(action, "default")}
          {other && button(other, "outline")}
        </div>
        {failure && <p className="mt-3 text-sm text-destructive">{failure}</p>}
      </section>
    </main>
  );
};

/** The app, or the problem that keeps it from opening. */
export const StartGate = ({ children }: { children: ReactNode }) => {
  const shown = useSyncExternalStore(subscribe, () => problem);
  return shown ? <StartProblem {...shown} /> : children;
};
