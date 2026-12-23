import type { ScanFinding } from "./findings";

/** The scanner stops itself after 10 seconds. Past this limit it is stuck on one file. */
const TIME_LIMIT_MS = 15_000;

const scans = new Map<string, { text: string; scan: Promise<ScanFinding[]> }>();

/** Why there is no answer, in words for the person. */
class NoAnswer extends Error {}

const run = (title: string, text: string) => {
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<ScanFinding[]>((resolve, reject) => {
    timer = setTimeout(() => reject(new NoAnswer("took too long")), TIME_LIMIT_MS);
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("message", ({ data }: MessageEvent<ScanFinding[]>) => resolve(data));
    worker.addEventListener("error", () => reject(new NoAnswer("the check stopped early")));
    worker.postMessage({ title, text });
  }).finally(() => {
    clearTimeout(timer);
    worker?.terminate();
  });
};

/**
 * Checks what a plugin can do, on this device and without running it. The answer is kept until the plugin's
 * content changes. A check that fails gives one `unchecked` finding and runs again next time.
 */
export const scanPlugin = ({ title = "", text = "" }: Record<string, string>): Promise<ScanFinding[]> => {
  const last = scans.get(title);
  if (last?.text === text) return last.scan;
  const scan = run(title, text).catch((error: unknown): ScanFinding[] => {
    scans.delete(title);
    const detail = error instanceof NoAnswer ? error.message : "the check could not start";
    return [{ kind: "unchecked", tiddler: title, line: 1, excerpt: "", detail }];
  });
  scans.set(title, { text, scan });
  return scan;
};
