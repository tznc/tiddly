import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it, vi } from "vitest";

import { base64ToBytes, findBridge, getPdfjs, loadPdfBytes } from "./pdf-loader";

type WorkerModule = { WorkerMessageHandler: { initializeFromPort(port: MessagePort): void } };

const ONE_PAGE = `%PDF-1.4
1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj
2 0 obj <</Type/Pages/Kids[3 0 R]/Count 1>> endobj
3 0 obj <</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]>> endobj
trailer <</Root 1 0 R>>`;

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

describe("getPdfjs", () => {
  it("shares a worker that outlives each document", async () => {
    const { WorkerMessageHandler } = await vi.importActual<WorkerModule>("pdfjs-dist/legacy/build/pdf.worker.mjs");
    const { port1, port2 } = new MessageChannel();
    class PortWorker {
      postMessage = port1.postMessage.bind(port1);
      addEventListener = port1.addEventListener.bind(port1);
      removeEventListener = port1.removeEventListener.bind(port1);
      terminate = () => port1.close();
      constructor() {
        port1.start();
        WorkerMessageHandler.initializeFromPort(port2);
        port2.start();
      }
    }
    vi.stubGlobal("Worker", PortWorker);
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:worker" }));
    const { pdfjs, worker } = await getPdfjs(() => pdfjsLib, { getTiddlerText: () => "" });
    const open = () => pdfjs.getDocument({ data: new TextEncoder().encode(ONE_PAGE), worker }).promise;
    const [first, second] = [await open(), await open()];

    const closing = first.loadingTask.destroy();
    const third = await open();
    await closing;
    expect((await second.getPage(1)).pageNumber).toBe(1);
    expect((await third.getPage(1)).pageNumber).toBe(1);
    await Promise.all([second.loadingTask.destroy(), third.loadingTask.destroy()]);
    port1.close();
    vi.unstubAllGlobals();
  });
});
