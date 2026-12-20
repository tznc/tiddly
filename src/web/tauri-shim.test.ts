import { describe, expect, it, vi } from "vitest";
import { type WebCore, installTauriShim } from "./tauri-shim";

// The test reaches into the untyped globals the shim installs.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;

const fakeCore = (
  answer: (cmd: string, args: unknown) => unknown,
): WebCore => ({
  invoke: (cmd, args) => {
    const result = answer(cmd, JSON.parse(args));
    if (result instanceof Error) throw result;
    return JSON.stringify(result ?? null);
  },
});

const setup = (
  answer: (cmd: string, args: unknown) => unknown = () => null,
  onChange: (core: WebCore) => void = () => {},
) => {
  const target: Loose = {};
  const loadCore = vi.fn(async () => fakeCore(answer));
  installTauriShim(target, loadCore, onChange);
  return { internals: target.__TAURI_INTERNALS__, target, loadCore };
};

describe("installTauriShim", () => {
  it("forwards app commands to the core as JSON", async () => {
    const answer = vi.fn((_cmd: string, args: unknown) => ({
      title: (args as { title: string }).title,
      text: "hi",
    }));
    const { internals } = setup(answer);
    await expect(
      internals.invoke("tw_get_tiddler", { title: "A" }),
    ).resolves.toEqual({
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
    const { internals } = setup(
      () => new Error("save_wiki is not available on the web"),
    );
    await expect(internals.invoke("save_wiki", {})).rejects.toBe(
      "save_wiki is not available on the web",
    );
  });

  it("answers event listen/unlisten without the core", async () => {
    const { internals, target, loadCore } = setup();
    const first = await internals.invoke("plugin:event|listen", { event: "a" });
    const second = await internals.invoke("plugin:event|listen", {
      event: "b",
    });
    expect(second).not.toBe(first);
    await expect(
      internals.invoke("plugin:event|unlisten", {}),
    ).resolves.toBeNull();
    expect(() =>
      target.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener("a", first),
    ).not.toThrow();
    expect(loadCore).not.toHaveBeenCalled();
  });

  it("rejects other plugin commands", async () => {
    const { internals } = setup();
    await expect(
      internals.invoke("plugin:deep-link|get_current", {}),
    ).rejects.toMatch(/not available on the web/);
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

  it("reports changes after a save or delete, not after a read", async () => {
    const onChange = vi.fn();
    const { internals } = setup(() => null, onChange);
    await internals.invoke("tw_get_tiddler", { title: "A" });
    expect(onChange).not.toHaveBeenCalled();
    await internals.invoke("tw_put_tiddler", { title: "A", fields: {} });
    await internals.invoke("tw_delete_tiddler", { title: "A" });
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});
