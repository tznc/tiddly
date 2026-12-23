import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "../components/sonner";
import type { CoreRequest, CoreResponse } from "./core-host";
import { showProblem, StartGate } from "./StartProblem";
import { connectWorkerCore } from "./worker-core";

const fakeWorker = (answer: (request: CoreRequest) => Omit<CoreResponse, "id">) => {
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
    const core = connectWorkerCore(fakeWorker((r) => ({ result: JSON.stringify([r.cmd, r.args]) })));
    const [a, b] = await Promise.all([core.invoke("one", "{}"), core.invoke("two", '{"x":1}')]);
    expect(JSON.parse(a)).toEqual(["one", "{}"]);
    expect(JSON.parse(b)).toEqual(["two", '{"x":1}']);
  });

  it("rejects with the worker's error", async () => {
    const core = connectWorkerCore(fakeWorker(() => ({ error: "save_wiki is not available on the web" })));
    await expect(core.invoke("save_wiki", "{}")).rejects.toThrow("save_wiki is not available on the web");
  });
});

describe("connectWorkerCore, when the browser cannot keep the wiki", () => {
  const persist = vi.fn();
  const press = (name: string) => userEvent.setup({ delay: null }).click(screen.getByRole("button", { name }));
  const downloads = () => {
    Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockReturnValue();
    return () => click.mock.contexts.map((link) => (link as HTMLAnchorElement).download);
  };

  beforeEach(() => {
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator) as Navigator, { storage: { persist } }));
    Element.prototype.setPointerCapture = () => {};
    render(createElement(StartGate, null, createElement(Toaster)));
  });

  afterEach(() => {
    act(() => showProblem(null));
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("stops at a wiki it could not open, and offers to try again or download a copy", async () => {
    const downloaded = downloads();
    const files = vi.fn(async (): Promise<string | undefined> => "{bad").mockResolvedValueOnce(undefined);
    const core = connectWorkerCore(
      fakeWorker(() => ({ error: "not JSON", wiki: "not-opened" })),
      files,
    );
    await expect(core.invoke("get_shared_app_state", "{}")).rejects.toThrow("not JSON");
    await screen.findByRole("heading", { name: "Tiddly could not open this wiki" });
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Try again", "Download a copy"]);
    await press("Download a copy");
    expect(await screen.findByText("This browser has no notes saved for this wiki.")).toBeTruthy();
    expect(downloaded()).toEqual([]);
    await press("Download a copy");
    expect(downloaded()).toEqual([expect.stringMatching(/^tiddly-wiki-.*\.txt$/)]);
  });

  it("says that changes are not saved, and tries again until they are", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const downloaded = downloads();
    let answer: Omit<CoreResponse, "id"> = {
      result: "{}",
      error: "This browser has no space left.",
      wiki: "not-saved",
    };
    const core = connectWorkerCore(fakeWorker(() => answer));
    const leave = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    await expect(core.invoke("tw_put_tiddler", '{"title":"A"}')).resolves.toBe("{}");
    await screen.findByText("Your last changes are not saved");
    expect(leave()).toBe(false);
    await press("Download a copy");
    await vi.waitFor(() => expect(downloaded()).toEqual([expect.stringMatching(/^tiddly-wiki-.*\.zip$/)]));
    await vi.advanceTimersByTimeAsync(6000);
    expect(screen.getByText("Your last changes are not saved")).toBeTruthy();
    answer = { wiki: "saved" };
    await vi.advanceTimersByTimeAsync(6000);
    await vi.waitFor(() => expect(screen.queryByText("Your last changes are not saved")).toBeNull());
    expect(leave()).toBe(true);
    vi.useRealTimers();
  });

  it("asks the browser to keep the wiki after the first edit, once", async () => {
    persist.mockClear();
    const core = connectWorkerCore(fakeWorker(() => ({ wiki: "saved" })));
    await core.invoke("tw_put_tiddler", '{"title":"$:/StoryList"}');
    expect(persist).not.toHaveBeenCalled();
    await core.invoke("tw_put_tiddler", '{"title":"A"}');
    await core.invoke("tw_put_tiddler", '{"title":"B"}');
    expect(persist).toHaveBeenCalledOnce();
  });
});
