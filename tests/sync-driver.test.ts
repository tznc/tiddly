import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SyncReport, SyncStatus } from "../src/lib/api";
import { SyncDriver } from "../src/sync/driver";

const linked: SyncStatus = {
  signedIn: true,
  keysReady: true,
  linkedWikiId: "w1",
  pending: 0,
  nextRoundAt: null,
  queuePosition: null,
};
const unlinked: SyncStatus = { ...linked, linkedWikiId: null };

const setup = (status: SyncStatus, rounds: Array<SyncReport | Error> = []) => {
  const syncNow = vi.fn(async () => {
    const next = rounds.shift() ?? { pushed: 0, pulled: 0, copied: 0, skipped: 0, rejected: 0 };
    if (next instanceof Error) throw next;
    return next;
  });
  const syncStatus = vi.fn(async () => status);
  const onPulled = vi.fn();
  const driver = new SyncDriver({ syncNow, syncStatus, onPulled }, { intervalMs: 30_000, debounceMs: 1_000 });
  return { driver, syncNow, syncStatus, onPulled };
};

describe("SyncDriver", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows the pending count after the round, not from before it", async () => {
    const { driver, syncStatus } = setup(linked, [{ pushed: 3, pulled: 0, copied: 0, skipped: 0, rejected: 0 }]);
    syncStatus.mockResolvedValueOnce({ ...linked, pending: 3 }).mockResolvedValue({ ...linked, pending: 0 });
    driver.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(driver.state.status?.pending).toBe(0);
    driver.stop();
  });

  it("refreshes the wiki after a round that only made a copy", async () => {
    const { driver, onPulled } = setup(linked, [{ pushed: 0, pulled: 0, copied: 1, skipped: 0, rejected: 0 }]);
    driver.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(onPulled).toHaveBeenCalledTimes(1);
    driver.stop();
  });

  it("syncs on start, on an interval and refreshes the wiki after pulling", async () => {
    const { driver, syncNow, onPulled } = setup(linked, [{ pushed: 0, pulled: 2, copied: 0, skipped: 0, rejected: 0 }]);
    driver.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(syncNow).toHaveBeenCalledTimes(1);
    expect(onPulled).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(syncNow).toHaveBeenCalledTimes(2);
    expect(onPulled).toHaveBeenCalledTimes(1);
    driver.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(syncNow).toHaveBeenCalledTimes(2);
  });

  it("waits for the next free round when the window closed before the end", async () => {
    const { driver, onPulled } = setup(linked, [
      { pushed: 0, pulled: 2, copied: 0, skipped: 0, rejected: 0, windowClosed: true },
    ]);
    driver.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(driver.state).toMatchObject({ lastError: "rate_limited", lastSyncedAt: null });
    expect(onPulled).toHaveBeenCalledTimes(1);
    driver.stop();
  });

  it("runs no round while a file cannot be read", async () => {
    const { driver, syncNow } = setup({ ...linked, unreadableFile: "tiddlers/A.tid" });
    driver.start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(syncNow).not.toHaveBeenCalled();
    driver.stop();
  });

  it("does nothing for a wiki that is not linked", async () => {
    const { driver, syncNow } = setup(unlinked);
    driver.start();
    driver.requestSoon();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(syncNow).not.toHaveBeenCalled();
    expect(driver.state.status).toEqual(unlinked);
    driver.stop();
  });

  it("debounces local changes into one round", async () => {
    const { driver, syncNow } = setup(linked);
    driver.start();
    await vi.advanceTimersByTimeAsync(0);
    syncNow.mockClear();
    driver.requestSoon();
    await vi.advanceTimersByTimeAsync(500);
    driver.requestSoon();
    await vi.advanceTimersByTimeAsync(999);
    expect(syncNow).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(syncNow).toHaveBeenCalledTimes(1);
    driver.stop();
  });

  it("runs once more when asked during a round, never two rounds at once", async () => {
    let release: () => void = () => {};
    const { driver, syncNow } = setup(linked);
    syncNow.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ pushed: 1, pulled: 0, copied: 0, skipped: 0, rejected: 0 });
        }),
    );
    driver.start();
    await vi.advanceTimersByTimeAsync(0);
    driver.requestNow();
    driver.requestNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(syncNow).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(syncNow).toHaveBeenCalledTimes(2);
    driver.stop();
  });

  it("records a blocking error and stops interval rounds until asked again", async () => {
    const { driver, syncNow } = setup(linked, [new Error("payment_required: Sync requires a paid subscription.")]);
    const seen: Array<string | null> = [];
    driver.subscribe((state) => seen.push(state.lastError));
    driver.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(driver.state.lastError).toBe("payment_required");
    await vi.advanceTimersByTimeAsync(90_000);
    expect(syncNow).toHaveBeenCalledTimes(1);

    driver.requestNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(syncNow).toHaveBeenCalledTimes(2);
    expect(driver.state.lastError).toBeNull();
    expect(seen).toContain("payment_required");
    driver.stop();
  });

  it("re-reads status after a free-plan wait so the panel shows the next round", async () => {
    const waiting: SyncStatus = { ...linked, pending: 2, nextRoundAt: "2026-12-18T10:00:00Z", queuePosition: 1 };
    const { driver, syncStatus } = setup(linked, [new Error("rate_limited: Free sync runs once an hour.")]);
    syncStatus.mockResolvedValueOnce(linked).mockResolvedValueOnce(waiting);
    driver.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(driver.state.lastError).toBe("rate_limited");
    expect(driver.state.status).toEqual(waiting);
    driver.stop();
  });

  it("keeps trying after a rate limit but stops on quota and wiki-limit errors", async () => {
    for (const [code, calls] of [
      ["rate_limited", 4],
      ["quota_exceeded", 1],
      ["wiki_limit", 1],
    ] as const) {
      const { driver, syncNow } = setup(linked, [
        new Error(`${code}: x`),
        new Error(`${code}: x`),
        new Error(`${code}: x`),
        new Error(`${code}: x`),
      ]);
      driver.start();
      await vi.advanceTimersByTimeAsync(90_000);
      expect(syncNow, code).toHaveBeenCalledTimes(calls);
      driver.stop();
    }
  });
});
