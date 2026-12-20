// The page side of the web core: sends commands to the worker (core-worker.ts)
// and resolves with its JSON answers.
import type { CoreRequest, CoreResponse } from "./core-host";
import type { WebCore } from "./tauri-shim";

type WorkerLike = Pick<Worker, "postMessage" | "addEventListener">;

export const connectWorkerCore = (worker: WorkerLike): WebCore => {
  let nextId = 1;
  const pending = new Map<number, (response: CoreResponse) => void>();
  worker.addEventListener("message", (event) => {
    const response = (event as MessageEvent<CoreResponse>).data;
    pending.get(response.id)?.(response);
    pending.delete(response.id);
  });
  return {
    invoke: (cmd, args) =>
      new Promise<string>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, ({ result, error }) =>
          error === undefined
            ? resolve(result ?? "null")
            : reject(new Error(error)),
        );
        worker.postMessage({ id, cmd, args } satisfies CoreRequest);
      }),
  };
};
