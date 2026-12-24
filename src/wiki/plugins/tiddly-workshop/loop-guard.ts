import { parseSource } from "./syntax";

export const LOOP_LIMIT_MS = 1000;

const LOOPS = new Set(["WhileStatement", "ForStatement", "DoStatement"]);

/**
 * Adds a check to every loop in JSX source, for the live preview only: a half-typed
 * `while (true)` would otherwise freeze the app. Lines stay where they were.
 */
export const guardLoops = (source: string): string => {
  const inserts: { at: number; text: string }[] = [];
  parseSource(source).iterate({
    enter: ({ name, node }) => {
      if (!LOOPS.has(name)) return;
      const body = name === "DoStatement" ? node.firstChild?.nextSibling : node.lastChild;
      if (!body || body.type.isError) return;
      inserts.push({ at: body.from, text: "{window.__workshopTick();" }, { at: body.to, text: "}" });
    },
  });
  let guarded = "";
  let copied = 0;
  for (const { at, text } of inserts.sort((a, b) => a.at - b.at)) {
    guarded += source.slice(copied, at) + text;
    copied = at;
  }
  return guarded + source.slice(copied);
};

/** The check: throws once the current task has looped for too long. `later` runs after the task. */
export const createTick = (
  now = () => performance.now(),
  later: (callback: () => void) => void = (callback) => void setTimeout(callback, 0),
  onStop: () => void = () => {},
) => {
  let started: number | null = null;
  return () => {
    if (started === null) {
      started = now();
      later(() => {
        started = null;
      });
    } else if (now() - started > LOOP_LIMIT_MS) {
      onStop();
      throw new Error("A loop ran for more than a second, so the preview stopped it.");
    }
  };
};
