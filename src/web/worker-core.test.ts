import { describe, expect, it } from "vitest";
import type { CoreRequest, CoreResponse } from "./core-host";
import { connectWorkerCore } from "./worker-core";

/** A worker whose other end answers each request with `answer`. */
const fakeWorker = (
  answer: (request: CoreRequest) => Omit<CoreResponse, "id">,
) => {
  const worker = new EventTarget() as EventTarget & {
    postMessage: (request: CoreRequest) => void;
  };
  worker.postMessage = (request) =>
    queueMicrotask(() =>
      worker.dispatchEvent(
        new MessageEvent("message", {
          data: { id: request.id, ...answer(request) },
        }),
      ),
    );
  return worker;
};

describe("connectWorkerCore", () => {
  it("sends each command to the worker and resolves with its result", async () => {
    const core = connectWorkerCore(
      fakeWorker((r) => ({ result: JSON.stringify([r.cmd, r.args]) })),
    );
    const [a, b] = await Promise.all([
      core.invoke("one", "{}"),
      core.invoke("two", '{"x":1}'),
    ]);
    expect(JSON.parse(a)).toEqual(["one", "{}"]);
    expect(JSON.parse(b)).toEqual(["two", '{"x":1}']);
  });

  it("rejects with the worker's error", async () => {
    const core = connectWorkerCore(
      fakeWorker(() => ({ error: "save_wiki is not available on the web" })),
    );
    await expect(core.invoke("save_wiki", "{}")).rejects.toThrow(
      "save_wiki is not available on the web",
    );
  });
});
