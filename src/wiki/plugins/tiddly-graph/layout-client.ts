import { layoutGraph, type GraphModel, type Point } from "./graph-layout";

/** The code of layout-worker.ts. The wiki build fills it in (vite-plugin-tiddlywiki.ts). */
declare const __GRAPH_LAYOUT_WORKER__: string;

const START_TIMEOUT_MS = 4000;

let workerUrl: string | undefined;

const openWorker = (): Worker | null => {
  try {
    workerUrl ??= URL.createObjectURL(new Blob([__GRAPH_LAYOUT_WORKER__], { type: "text/javascript" }));
    return new Worker(workerUrl);
  } catch {
    return null;
  }
};

/**
 * Lays the graph out in a worker, so a large one does not freeze the page. Returns a function that stops it.
 * Where a blob worker cannot start, as in some webviews, the page does the work itself.
 */
export const startLayout = (
  model: GraphModel,
  aspect: number,
  onDone: (positions: Map<string, Point>) => void,
): (() => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const worker = openWorker();
  const stop = (): void => {
    clearTimeout(timer);
    worker?.removeEventListener("message", receive);
    worker?.removeEventListener("error", layOutHere);
    worker?.terminate();
  };
  const receive = ({ data }: MessageEvent<"started" | Map<string, Point>>): void => {
    if (data === "started") return clearTimeout(timer);
    stop();
    onDone(data);
  };
  const layOutHere = (): void => {
    stop();
    // This blocks the page, so a frame is left to paint the message. The wait is also for the page to reach its
    // width: the details panel narrows it just after it opens, which would lay the graph out twice.
    timer = setTimeout(() => onDone(layoutGraph(model, aspect)), 100);
  };
  if (worker) {
    worker.addEventListener("message", receive);
    worker.addEventListener("error", layOutHere);
    timer = setTimeout(layOutHere, START_TIMEOUT_MS);
    worker.postMessage({ model, aspect });
  } else {
    layOutHere();
  }
  return stop;
};
