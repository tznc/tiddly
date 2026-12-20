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
    const core = await loadWebCore("/app/", importModule);
    expect(importModule).toHaveBeenCalledWith("/app/core/tiddly_web_core.js");
    expect(init).toHaveBeenCalledOnce();
    expect(core).toBeInstanceOf(WebCore);
  });
});
