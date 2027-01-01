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
    const core = await loadWebCore("/web/", async () => undefined, importModule);
    expect(importModule).toHaveBeenCalledWith("/web/core/tiddly_web_core.js");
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
      loadWebCore("/web/", async (key) => (key === "files" ? saved : undefined), importModule),
    ).resolves.toBe(reopened);
    expect(WebCore.fromFiles).toHaveBeenCalledWith(saved);
  });

  it("does not start a fresh wiki in place of one it cannot read", async () => {
    class WebCore {
      static fromFiles = (files: string) => {
        if (files === "bad") throw new Error("not JSON");
        const importDb = () => {
          throw new Error("not a database");
        };
        return Object.assign(new WebCore(), { importDb });
      };
      invoke() {
        return "null";
      }
    }
    const importModule = async () => ({ default: async () => {}, WebCore });
    const open = (loadSaved: Parameters<typeof loadWebCore>[1]) => loadWebCore("/web/", loadSaved, importModule);
    await expect(open(async (key) => (key === "files" ? "bad" : undefined))).rejects.toThrow("not JSON");
    await expect(open(async () => Promise.reject(new Error("no read")))).rejects.toThrow("no read");
    const db = new Uint8Array([1]);
    await expect(open(async (key) => ({ files: "{}", db })[key as "db"])).rejects.toThrow("not a database");
  });

  it("restores the saved device keys, approval key and sync database, then renames the former titles", async () => {
    const importSecrets = vi.fn();
    const importApprovalKey = vi.fn();
    const importDb = vi.fn();
    const renameFormerTitles = vi.fn(() => expect(importDb).toHaveBeenCalled());
    class WebCore {
      static fromFiles = () =>
        Object.assign(new WebCore(), { importSecrets, importApprovalKey, importDb, renameFormerTitles });
      invoke() {
        return "null";
      }
    }
    const db = new Uint8Array([1]);
    const saved = { files: "{}", secrets: '{"k":"AA"}', approval: '{"a":"BB"}', db };
    const importModule = async () => ({ default: async () => {}, WebCore });
    await loadWebCore("/web/", async (key) => saved[key], importModule);
    expect(importSecrets).toHaveBeenCalledWith('{"k":"AA"}');
    expect(importApprovalKey).toHaveBeenCalledWith('{"a":"BB"}');
    expect(importDb).toHaveBeenCalledWith(db);
    expect(renameFormerTitles).toHaveBeenCalled();
  });
});
