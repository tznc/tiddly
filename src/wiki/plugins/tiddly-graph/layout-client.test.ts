import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { layoutGraph, type GraphModel, type Point } from "./graph-layout";
import { startLayout } from "./layout-client";

const model: GraphModel = {
  nodes: ["A", "B"].map((id) => ({ id, kind: "note", degree: 1 })),
  edges: [{ source: "A", target: "B", relation: "wikilink" }],
};

class FakeWorker extends EventTarget {
  static last: FakeWorker;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    super();
    FakeWorker.last = this;
  }
  say(data: unknown): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

describe("startLayout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("__GRAPH_LAYOUT_WORKER__", "worker code");
    vi.stubGlobal("Worker", FakeWorker);
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:layout" }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("hands the model to the worker, and ends it when the positions come back", () => {
    const done = vi.fn();
    startLayout(model, 1.5, done);
    const worker = FakeWorker.last;
    expect(worker.postMessage).toHaveBeenCalledWith({ model, aspect: 1.5 });
    worker.say("started");
    vi.advanceTimersByTime(60_000);
    expect(done).not.toHaveBeenCalled();
    const positions = new Map<string, Point>([["A", { x: 1, y: 2 }]]);
    worker.say(positions);
    expect(done).toHaveBeenCalledExactlyOnceWith(positions);
    expect(worker.terminate).toHaveBeenCalled();
  });

  it("stops the worker when a newer layout takes its place", () => {
    const done = vi.fn();
    const cancel = startLayout(model, 1.5, done);
    cancel();
    expect(FakeWorker.last.terminate).toHaveBeenCalled();
    FakeWorker.last.say(new Map());
    vi.advanceTimersByTime(60_000);
    expect(done).not.toHaveBeenCalled();
  });

  it.each([
    ["cannot be made", () => vi.stubGlobal("Worker", undefined), () => {}],
    ["fails", () => {}, () => FakeWorker.last.dispatchEvent(new Event("error"))],
    ["never starts", () => {}, () => {}],
  ])("lays the graph out on the page when the worker %s", (_case, before, after) => {
    before();
    const done = vi.fn();
    startLayout(model, 1.5, done);
    after();
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5_000);
    expect(done).toHaveBeenCalledExactlyOnceWith(layoutGraph(model, 1.5));
  });
});
