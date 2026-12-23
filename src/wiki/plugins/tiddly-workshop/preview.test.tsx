import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newDraft } from "./drafts";
import { ANSWER_LIMIT_MS, PREVIEW_DELAY_MS, useLivePreview } from "./preview";
import type { FrameMessage } from "./protocol";

const draft = newDraft({ allTitles: () => [], getTiddler: () => undefined }, "Reading list");

const RUNNING = "tiddly.workshop.running";

const Preview = () => {
  const { frame, state } = useLivePreview(draft);
  return <iframe ref={frame} title={state} />;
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
});
