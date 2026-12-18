import { describe, expect, it, vi } from "vitest";
import { base64ToBytes, findBridge, loadPdfBytes } from "./pdf-loader";

describe("base64ToBytes", () => {
  it("decodes base64, ignoring line breaks", () => {
    expect([...base64ToBytes("JVBE\nRi0x")]).toEqual([...new TextEncoder().encode("%PDF-1")]);
  });
});

describe("loadPdfBytes", () => {
  const wiki = { getTiddlerText: vi.fn(() => "JVBERg==") };

  it("prefers the bridge, keeping the store untouched", async () => {
    const bridge = { tw_get_tiddler: vi.fn(async () => ({ text: "JVBERi0x" })) };
    expect([...(await loadPdfBytes("Paper.pdf", bridge, wiki))]).toEqual([...new TextEncoder().encode("%PDF-1")]);
    expect(bridge.tw_get_tiddler).toHaveBeenCalledWith("Paper.pdf");
    expect(wiki.getTiddlerText).not.toHaveBeenCalled();
  });

  it("falls back to the store without a bridge", async () => {
    expect([...(await loadPdfBytes("Paper.pdf", undefined, wiki))]).toEqual([...new TextEncoder().encode("%PDF")]);
  });

  it("rejects an empty tiddler", async () => {
    await expect(loadPdfBytes("Empty.pdf", undefined, { getTiddlerText: () => "" })).rejects.toThrow("no PDF data");
  });
});

describe("findBridge", () => {
  it("looks in the window, then its parent", () => {
    const bridge = { tw_get_tiddler: vi.fn() };
    const parent = { __TW_TAURI_BRIDGE__: bridge } as unknown as Window;
    expect(findBridge({ parent } as unknown as Window)).toBe(bridge);
    expect(findBridge({ parent: {} } as unknown as Window)).toBeUndefined();
  });
});
