import { afterEach, describe, expect, it, vi } from "vitest";

import {
  installTiddlyAi,
  requireAiBridge,
  runAi,
  type AiBridge,
  type AiEventPayload,
  type AiExitPayload,
} from "./client";

type BridgeHost = Omit<Window, "__TW_TAURI_BRIDGE__"> & { __TW_TAURI_BRIDGE__?: Record<string, unknown> };

const setBridge = (bridge?: Record<string, unknown>): void => {
  (window as BridgeHost).__TW_TAURI_BRIDGE__ = bridge;
};

const fakeBridge = () => {
  let onEvent: (payload: AiEventPayload) => void = () => {};
  let onExit: (payload: AiExitPayload) => void = () => {};
  const unsubscribe = vi.fn();
  const bridge = {
    tw_get_status: vi.fn().mockResolvedValue({ wikiRootPath: "/wiki" }),
    ai_run: vi.fn().mockResolvedValue({ runId: "r1" }),
    ai_cancel: vi.fn().mockResolvedValue(undefined),
    ai_provider_status: vi.fn().mockResolvedValue({ available: true, version: "2.1", error: null }),
    ai_subscribe: vi.fn((event: typeof onEvent, exit: typeof onExit) => {
      onEvent = event;
      onExit = exit;
      return unsubscribe;
    }),
  } satisfies AiBridge;
  return {
    bridge,
    unsubscribe,
    emit: (runId: string, event: AiEventPayload["event"]) => onEvent({ runId, event }),
    exit: (runId: string, exitCode: number | null, error: string | null = null) => onExit({ runId, exitCode, error }),
  };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  setBridge(undefined);
  vi.restoreAllMocks();
});

describe("requireAiBridge", () => {
  it("throws when the window bridge is missing", () => {
    expect(() => requireAiBridge()).toThrow(/window\.__TW_TAURI_BRIDGE__ is missing/);
  });

  it("throws when an ai API is missing", () => {
    setBridge({ tw_get_status: vi.fn() });
    expect(() => requireAiBridge()).toThrow(/ai_run API is missing/);
  });
});

describe("runAi", () => {
  it("sends the request, streams this run's text and resolves on done", async () => {
    const fake = fakeBridge();
    const deltas: string[] = [];
    const promise = runAi(fake.bridge, {
      cwd: "/wiki",
      prompt: "hi",
      onEvent: (event) => event.kind === "textDelta" && deltas.push(event.text),
    });
    await flush();
    fake.emit("other", { kind: "textDelta", text: "ignored" });
    fake.emit("r1", { kind: "started", providerSessionId: "s1", model: "m" });
    fake.emit("r1", { kind: "textDelta", text: "he" });
    fake.emit("r1", { kind: "textDelta", text: "llo" });
    fake.emit("r1", { kind: "done", result: "hello", isError: false, providerSessionId: "s1", costUsd: 0.01 });
    fake.exit("r1", 0);

    await expect(promise).resolves.toEqual({
      text: "hello",
      providerSessionId: "s1",
      costUsd: 0.01,
      editedFiles: false,
    });
    expect(fake.bridge.ai_run).toHaveBeenCalledWith({ provider: "claude", cwd: "/wiki", prompt: "hi" });
    expect(deltas).toEqual(["he", "llo"]);
    expect(fake.unsubscribe).toHaveBeenCalled();
  });

  it("replays events that arrive before ai_run returns the run id", async () => {
    const fake = fakeBridge();
    let resolveRun: (value: { runId: string }) => void = () => {};
    fake.bridge.ai_run.mockReturnValue(new Promise((resolve) => (resolveRun = resolve)));
    const promise = runAi(fake.bridge, { cwd: "/wiki", prompt: "hi" });
    fake.emit("r1", { kind: "done", result: "early", isError: false, providerSessionId: null, costUsd: null });
    fake.exit("r1", 0);
    resolveRun({ runId: "r1" });
    await expect(promise).resolves.toMatchObject({ text: "early" });
  });

  it("reports file edits so callers can resync", async () => {
    const fake = fakeBridge();
    const promise = runAi(fake.bridge, { cwd: "/wiki", prompt: "edit" });
    await flush();
    fake.emit("r1", { kind: "toolUse", id: "t1", name: "Edit", input: {} });
    fake.emit("r1", { kind: "done", result: "ok", isError: false, providerSessionId: null, costUsd: null });
    fake.exit("r1", 0);
    await expect(promise).resolves.toMatchObject({ editedFiles: true });
  });

  it("rejects with stderr when the process exits without a result", async () => {
    const fake = fakeBridge();
    const promise = runAi(fake.bridge, { cwd: "/wiki", prompt: "hi" });
    await flush();
    fake.exit("r1", 1, "Not logged in");
    await expect(promise).rejects.toThrow("Not logged in");
  });

  it("rejects when the result is an error", async () => {
    const fake = fakeBridge();
    const promise = runAi(fake.bridge, { cwd: "/wiki", prompt: "hi" });
    await flush();
    fake.emit("r1", { kind: "done", result: "rate limited", isError: true, providerSessionId: "s1", costUsd: null });
    fake.exit("r1", 1);
    await expect(promise).rejects.toMatchObject({ message: "rate limited", providerSessionId: "s1" });
  });

  it("cancels the run when the signal aborts", async () => {
    const fake = fakeBridge();
    const controller = new AbortController();
    const promise = runAi(fake.bridge, { cwd: "/wiki", prompt: "hi", signal: controller.signal });
    await flush();
    controller.abort();
    await expect(promise).rejects.toThrow(/cancelled/i);
    expect(fake.bridge.ai_cancel).toHaveBeenCalledWith("r1");
  });
});

describe("installTiddlyAi", () => {
  it("exposes $tw.tiddlyAi.complete, scoped to the wiki folder, and resyncs after edits", async () => {
    const fake = fakeBridge();
    setBridge(fake.bridge);
    const syncFromServer = vi.fn();
    const tw: { tiddlyAi?: ReturnType<typeof installTiddlyAi>; syncer: { syncFromServer: () => void } } = {
      syncer: { syncFromServer },
    };
    installTiddlyAi(tw);

    const promise = tw.tiddlyAi!.complete("hi", { model: "sonnet" });
    await flush();
    await flush();
    fake.emit("r1", { kind: "toolUse", id: "t1", name: "Write", input: {} });
    fake.emit("r1", { kind: "done", result: "hello", isError: false, providerSessionId: null, costUsd: null });
    fake.exit("r1", 0);

    await expect(promise).resolves.toBe("hello");
    expect(fake.bridge.ai_run).toHaveBeenCalledWith({
      provider: "claude",
      cwd: "/wiki",
      prompt: "hi",
      model: "sonnet",
    });
    expect(syncFromServer).toHaveBeenCalled();
  });

  it("status reports the provider CLI", async () => {
    const fake = fakeBridge();
    setBridge(fake.bridge);
    const tw: { tiddlyAi?: ReturnType<typeof installTiddlyAi> } = {};
    installTiddlyAi(tw);
    await expect(tw.tiddlyAi!.status()).resolves.toMatchObject({ available: true });
    expect(fake.bridge.ai_provider_status).toHaveBeenCalledWith("claude");
  });
});
