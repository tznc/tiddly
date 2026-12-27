import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveToFile } from "./save-to-file";

const oneSaveAtATimeSyncer = (titles: string[], flushError?: Error) => {
  const saved: string[] = [];
  const dirty = [...titles];
  const tiddlerInfo: Record<string, { changeCount: number; timestampLastSaved?: Date }> = {};
  for (const title of titles) tiddlerInfo[title] = { changeCount: 0, timestampLastSaved: new Date() };
  let queued: string | null = null;
  const processTaskQueue = vi.fn(() => {
    const recent = dirty[0] && tiddlerInfo[dirty[0]].timestampLastSaved;
    if (!queued && !recent) queued = dirty.shift() ?? null;
  });
  const flush = vi.fn(async () => {
    if (flushError) throw flushError;
    if (!queued) return;
    saved.push(queued);
    tiddlerInfo[queued] = { changeCount: 1, timestampLastSaved: new Date() };
    queued = null;
  });
  const wiki = { getChangeCount: () => 1 };
  return { saved, flush, syncer: { tiddlerInfo, processTaskQueue, syncadaptor: { flush } }, wiki };
};

describe("saveToFile", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("writes at once, also when the tiddler was saved a moment ago", () => {
    const { syncer, wiki, flush, saved } = oneSaveAtATimeSyncer(["D"]);
    void saveToFile(syncer, wiki, "D");
    expect(flush).toHaveBeenCalledOnce();
    expect(saved).toEqual(["D"]);
  });

  it("goes on until the tiddler is written, when another save is ahead of it", async () => {
    const { syncer, wiki, saved } = oneSaveAtATimeSyncer(["Note", "D"]);
    delete syncer.tiddlerInfo.Note.timestampLastSaved;
    const done = saveToFile(syncer, wiki, "D");
    await vi.runAllTimersAsync();
    await done;
    expect(saved).toEqual(["Note", "D"]);
  });

  it("leaves a failed save to the syncer", async () => {
    const { syncer, wiki, flush } = oneSaveAtATimeSyncer(["D"], new Error("disk full"));
    await saveToFile(syncer, wiki, "D");
    expect(flush).toHaveBeenCalledOnce();
  });

  it("does nothing without a syncer that can flush", async () => {
    const { wiki } = oneSaveAtATimeSyncer(["D"]);
    await expect(saveToFile(undefined, wiki, "D")).resolves.toBeUndefined();
  });
});
