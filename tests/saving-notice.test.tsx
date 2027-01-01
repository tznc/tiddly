import { act, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "../src/App";
import { emitEvent, setCommandHandler } from "./setup";
import { TestWiki } from "./test-utils";

describe("a save that takes long while the window leaves", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    vi.restoreAllMocks();
  });

  const open = async (writeMs: number) => {
    const answers: string[] = [];
    setCommandHandler("leave_window", () => void answers.push("leave"));
    setCommandHandler("stay_in_window", () => void answers.push("stay"));
    setCommandHandler("still_saving", () => void answers.push("saving"));
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    const { $tw, __TW_TAURI_BRIDGE__: bridge } = session.iframeWin as Window & { $tw?: any; __TW_TAURI_BRIDGE__?: any };
    const put = bridge.tw_put_tiddler.bind(bridge);
    const delay = { ms: writeMs, fails: false };
    vi.spyOn(bridge, "tw_put_tiddler").mockImplementation(async (title, fields) => {
      const { ms, fails } = delay;
      await new Promise((resolve) => setTimeout(resolve, ms));
      if (fails) throw new Error("disk says no");
      return put(title, fields);
    });
    const close = async (notes: number) => {
      for (let n = 0; n < notes; n++) $tw.wiki.addTiddler(new $tw.Tiddler({ title: `Late ${n}`, text: `${writeMs}` }));
      await act(async () => emitEvent("leave-window", "close"));
    };
    const openNoteWindow = async () => {
      setCommandHandler("open_note_window", () => {});
      const source = session.iframeWin as unknown as Window;
      const data = { type: "tiddly:open-note-window", title: "Late 0" };
      await act(async () => void window.dispatchEvent(new MessageEvent("message", { source, data })));
    };
    const add = () => $tw.wiki.addTiddler(new $tw.Tiddler({ title: "Late 0", text: "typed" }));
    const region = () => session.iframeBody.querySelector("[role=status].fixed");
    const notice = () => region()?.querySelector("span")?.textContent ?? "";
    const press = (name: string) => session.user.click(within(region() as HTMLElement).getByRole("button", { name }));
    return { answers, close, delay, add, openNoteWindow, notice, press };
  };

  const SAVING = /^Saving…/;
  const corner = () => document.querySelectorAll("[data-sonner-toast]");

  it("says so in one line, and tells Rust until all is written", async () => {
    const { answers, close, notice } = await open(600);
    await close(5);
    await waitFor(() => expect(notice()).toMatch(/^Saving… \d notes? left$/), { timeout: 2500 });
    expect(corner()).toHaveLength(0);
    await waitFor(() => expect(answers).toContain("leave"), { timeout: 8000 });
    expect(answers.filter((answer) => answer === "saving").length).toBeGreaterThan(1);
    await waitFor(() => expect(notice()).toBe(""));
  }, 15_000);

  it("says nothing on a quick close", async () => {
    const { answers, close, notice } = await open(0);
    await close(2);
    await waitFor(() => expect(answers).toEqual(["leave"]), { timeout: 4000 });
    expect(notice()).toBe("");
  });

  it("stays when a write hangs, and offers not to wait on the next try", async () => {
    const { answers, close, delay, notice, press } = await open(60_000);
    await close(1);
    await waitFor(() => expect(answers).toContain("stay"), { timeout: 14_000 });
    expect(answers.filter((answer) => answer === "saving").length).toBeGreaterThan(4);
    await waitFor(() => expect(notice()).toBe("Not saved: Saving takes too long."));
    await press("Cancel");
    expect(notice()).toBe("");

    delay.ms = 0;
    await close(1);
    await waitFor(() => expect(notice()).toMatch(SAVING), { timeout: 2500 });
    await press("Close anyway");
    await waitFor(() => expect(answers.at(-1)).toBe("leave"));
    expect(corner()).toHaveLength(0);
  }, 30_000);

  it("takes the question back once a write that hung is done", async () => {
    const { answers, close, delay, notice } = await open(12_000);
    await close(1);
    await waitFor(() => expect(notice()).toBe("Not saved: Saving takes too long."), { timeout: 14_000 });
    expect(answers).toContain("stay");
    delay.ms = 0;
    await waitFor(() => expect(notice()).toBe(""), { timeout: 10_000 });
  }, 30_000);

  it("closes Settings, which would cover the question", async () => {
    const { close, delay, notice } = await open(0);
    await act(async () => emitEvent("open-settings", null));
    await screen.findByRole("dialog", { name: "Settings" });
    delay.fails = true;
    await close(1);
    await waitFor(() => expect(notice()).toBe("Not saved: disk says no."), { timeout: 4000 });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());
  }, 15_000);

  it("keeps the reason when the next try fails just after its first report", async () => {
    const { answers, close, delay, notice } = await open(0);
    delay.fails = true;
    await close(1);
    await waitFor(() => expect(notice()).toBe("Not saved: disk says no."), { timeout: 4000 });
    delay.ms = 1100;
    answers.length = 0;
    await close(1);
    await waitFor(() => expect(answers).toContain("stay"), { timeout: 5000 });
    await waitFor(() => expect(notice()).toBe("Not saved: disk says no."));
  }, 15_000);

  it("says again that a note is not saved when a switch of window hangs", async () => {
    const { delay, add, openNoteWindow, notice } = await open(0);
    const told = () => expect(notice()).toBe("Not saved: disk says no. Retrying…");
    delay.fails = true;
    add();
    await waitFor(told, { timeout: 5000 });
    delay.ms = 60_000;
    await openNoteWindow();
    await waitFor(() => expect(notice()).toMatch(SAVING), { timeout: 4000 });
    await waitFor(told, { timeout: 14_000 });
  }, 40_000);
});
