import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newDraft } from "./drafts";
import { ANSWER_LIMIT_MS, PREVIEW_DELAY_MS, previewMessage, SETTLE_MS, useLivePreview } from "./preview";
import type { FrameMessage } from "./protocol";

const draft = newDraft({ allTitles: () => [], getTiddler: () => undefined }, "Reading list");

const RUNNING = "tiddly.workshop.running";

const Preview = () => {
  const { frame, state, logs, failure, isShown } = useLivePreview(draft);
  return (
    <>
      <iframe ref={frame} title={state} />
      <output>{JSON.stringify({ logs: logs.map(({ text }) => text), failure, isShown })}</output>
    </>
  );
};

const answer = (data: FrameMessage) =>
  act(async () => {
    const source = screen.getByTitle<HTMLIFrameElement>(/./).contentWindow;
    window.dispatchEvent(new CustomEvent("tiddly:sandbox-message", { detail: { source, data } }));
  });
const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));

const openWithoutAnswer = async () => {
  render(<Preview />);
  await answer({ type: "tiddly:workshop-ready" });
  await wait(PREVIEW_DELAY_MS);
  expect(localStorage.getItem(RUNNING)).toBe(draft.slug);
};
const stateAfterReopening = () => {
  cleanup();
  render(<Preview />);
  return screen.getByTitle(/./).title;
};

describe("previewMessage", () => {
  it("dates the sample notes now, so that filters on new or changed notes find them", () => {
    vi.useFakeTimers({ now: new Date("2026-03-04T05:06:07.089Z") });
    const { message } = previewMessage(draft, { run: 1, reset: true, dark: false });
    vi.useRealTimers();
    expect(message?.notes[0]).toMatchObject({
      title: "Dune",
      created: "20260304050607089",
      modified: "20260304050607089",
    });
  });
});

describe("useLivePreview", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.useRealTimers();
  });

  it("stays paused after a plugin hung the app, until the user runs it", () => {
    localStorage.setItem(RUNNING, draft.slug);
    expect(stateAfterReopening()).toBe("paused");
    expect(stateAfterReopening()).toBe("paused");
  });

  it("stays paused after a plugin stopped answering", async () => {
    await openWithoutAnswer();
    await wait(ANSWER_LIMIT_MS);
    expect(screen.getByTitle("stuck")).toBeTruthy();
    expect(stateAfterReopening()).toBe("paused");
  });

  it("does not take leaving the page in the middle of an update for a hang", async () => {
    await openWithoutAnswer();
    expect(stateAfterReopening()).toBe("starting");
  });

  it("does not take closing or reloading the app in the middle of an update for a hang", async () => {
    await openWithoutAnswer();
    window.dispatchEvent(new Event("pagehide"));
    expect(localStorage.getItem(RUNNING)).toBeNull();
  });

  it("keeps the mark for a while after the plugin shows, because a timer can still hang the app", async () => {
    await openWithoutAnswer();
    await answer({ type: "tiddly:workshop-rendered", run: 1 });
    await wait(SETTLE_MS - 1);
    expect(localStorage.getItem(RUNNING)).toBe(draft.slug);
    await wait(1);
    expect(localStorage.getItem(RUNNING)).toBeNull();
  });

  it("says when the version on screen ran, and when it must not run in the wiki", async () => {
    const seen = () => JSON.parse(screen.getByRole("status").textContent ?? "") as object;
    await openWithoutAnswer();
    expect(seen()).toMatchObject({ failure: null, isShown: false });
    await answer({ type: "tiddly:workshop-failed", run: 1, reason: "loop" });
    await answer({ type: "tiddly:workshop-rendered", run: 1 });
    expect(seen()).toMatchObject({ failure: "loop", isShown: true });
    await answer({ type: "tiddly:workshop-failed", run: 1, reason: "crash" });
    expect(seen()).toMatchObject({ failure: "loop" });
  });

  it("says that a plugin which crashed must not run in the wiki", async () => {
    await openWithoutAnswer();
    await answer({ type: "tiddly:workshop-failed", run: 1, reason: "crash" });
    expect(JSON.parse(screen.getByRole("status").textContent ?? "")).toMatchObject({ failure: "crash" });
  });

  it("ignores a log message that is not one, which a plugin can send itself", async () => {
    await openWithoutAnswer();
    const odd = { toString: null, valueOf: null };
    const log = (level: unknown, text: unknown) =>
      answer({ type: "tiddly:workshop-log", run: 1, level, text } as unknown as FrameMessage);
    await log("log", odd);
    await log({ a: 1 }, "text");
    await log("log", "fine");
    expect(screen.getByRole("status").textContent).toContain('"logs":["fine"]');
  });
});
