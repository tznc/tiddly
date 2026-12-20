import { describe, expect, it, vi } from "vitest";
import { type WebCore, installTauriShim } from "./tauri-shim";

type Internals = {
  invoke: (cmd: string, args: unknown) => Promise<unknown>;
  transformCallback: (callback: (response: unknown) => void) => number;
  unregisterCallback: (id: number) => void;
  metadata: { currentWindow: { label: string }; currentWebview: { label: string } };
};

type Loose = Record<string, unknown> & {
  __TAURI_INTERNALS__: Internals;
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: (event: string, id: unknown) => void };
} & Record<`_${number}`, (response: unknown) => void>;

const fakeCore = (answer: (cmd: string, args: unknown) => unknown): WebCore => ({
  invoke: (cmd, args) => {
    const result = answer(cmd, JSON.parse(args));
    if (result instanceof Error) throw result;
    return JSON.stringify(result ?? null);
  },
});

const setup = (answer: (cmd: string, args: unknown) => unknown = () => null) => {
  const target = {} as Loose;
  const loadCore = vi.fn(async () => fakeCore(answer));
  installTauriShim(target, loadCore);
  return { internals: target.__TAURI_INTERNALS__, target, loadCore };
};

describe("installTauriShim", () => {
  it("forwards app commands to the core as JSON", async () => {
    const answer = vi.fn((_cmd: string, args: unknown) => ({
      title: (args as { title: string }).title,
      text: "hi",
    }));
    const { internals } = setup(answer);
    await expect(internals.invoke("tw_get_tiddler", { title: "A" })).resolves.toEqual({
      title: "A",
      text: "hi",
    });
    expect(answer).toHaveBeenCalledWith("tw_get_tiddler", { title: "A" });
  });

  it("loads the core once, on first use", async () => {
    const { internals, loadCore } = setup();
    expect(loadCore).not.toHaveBeenCalled();
    await internals.invoke("tw_get_status", {});
    await internals.invoke("tw_get_status", {});
    expect(loadCore).toHaveBeenCalledTimes(1);
  });

  it("rejects when the core refuses a command", async () => {
    const { internals } = setup(() => new Error("save_wiki is not available on the web"));
    await expect(internals.invoke("save_wiki", {})).rejects.toBe("save_wiki is not available on the web");
  });

  it("answers event listen/unlisten without the core", async () => {
    const { internals, target, loadCore } = setup();
    const first = await internals.invoke("plugin:event|listen", { event: "a" });
    const second = await internals.invoke("plugin:event|listen", {
      event: "b",
    });
    expect(second).not.toBe(first);
    await expect(internals.invoke("plugin:event|unlisten", {})).resolves.toBeNull();
    expect(() => target.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener("a", first)).not.toThrow();
    expect(loadCore).not.toHaveBeenCalled();
  });

  it("rejects other plugin commands", async () => {
    const { internals } = setup();
    await expect(internals.invoke("plugin:deep-link|get_current", {})).rejects.toMatch(/not available on the web/);
  });

  it("registers callbacks under ids and drops them on unregister", () => {
    const { internals, target } = setup();
    const cb = vi.fn();
    const id = internals.transformCallback(cb);
    target[`_${id}`]("x");
    expect(cb).toHaveBeenCalledWith("x");
    internals.unregisterCallback(id);
    expect(target[`_${id}`]).toBeUndefined();
  });

  it("names the window and webview for getCurrentWindow()", () => {
    const { internals } = setup();
    expect(internals.metadata.currentWindow.label).toBe("main");
    expect(internals.metadata.currentWebview.label).toBe("main");
  });

  it("waits for a core that answers asynchronously, like the worker", async () => {
    const target = {} as Loose;
    installTauriShim(target, async () => ({ invoke: async () => '{"a":1}' }));
    await expect(target.__TAURI_INTERNALS__.invoke("tw_get_status", {})).resolves.toEqual({ a: 1 });
  });
});
