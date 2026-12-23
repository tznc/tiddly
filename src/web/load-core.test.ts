import { describe, expect, it, vi } from "vitest";
import { loadWebCore } from "./load-core";

describe("loadWebCore", () => {
  it("imports the wasm-bindgen module from <base>core/, inits it and builds a WebCore", async () => {
    const init = vi.fn(async () => {});
    class WebCore {
      invoke() {
        return "null";
      }
    }
    const importModule = vi.fn(async () => ({ default: init, WebCore }));
    const core = await loadWebCore("/app/", async () => undefined, importModule);
    expect(importModule).toHaveBeenCalledWith("/app/core/tiddly_web_core.js");
    expect(init).toHaveBeenCalledOnce();
    expect(core).toBeInstanceOf(WebCore);
  });

  it("reopens the saved wiki folder when there is one", async () => {
    const saved = '{"tiddlers/A.tid":"title: A"}';
    const reopened = { invoke: () => "null" };
    class WebCore {
      static fromFiles = vi.fn(() => reopened);
      invoke() {
        return "null";
      }
    }
    const importModule = async () => ({ default: async () => {}, WebCore });
    await expect(
      loadWebCore("/app/", async (key) => (key === "files" ? saved : undefined), importModule),
    ).resolves.toBe(reopened);
    expect(WebCore.fromFiles).toHaveBeenCalledWith(saved);
  });

  it("starts a fresh wiki when the saved folder cannot be read back", async () => {
    class WebCore {
      static fromFiles = () => {
        throw new Error("bad");
      };
      invoke() {
        return "null";
      }
    }
    const importModule = async () => ({ default: async () => {}, WebCore });
    await expect(
      loadWebCore("/app/", async (key) => (key === "files" ? "{}" : undefined), importModule),
    ).resolves.toBeInstanceOf(WebCore);
  });

  it("restores the saved device keys, approval key and sync database", async () => {
    const importSecrets = vi.fn();
    const importApprovalKey = vi.fn();
    const importDb = vi.fn();
    class WebCore {
      static fromFiles = () => Object.assign(new WebCore(), { importSecrets, importApprovalKey, importDb });
      invoke() {
        return "null";
      }
    }
    const db = new Uint8Array([1]);
    const saved = { files: "{}", secrets: '{"k":"AA"}', approval: '{"a":"BB"}', db };
    const importModule = async () => ({ default: async () => {}, WebCore });
    await loadWebCore("/app/", async (key) => saved[key], importModule);
    expect(importSecrets).toHaveBeenCalledWith('{"k":"AA"}');
    expect(importApprovalKey).toHaveBeenCalledWith('{"a":"BB"}');
    expect(importDb).toHaveBeenCalledWith(db);
  });
});
