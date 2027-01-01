/**
 * Loads a PDF tiddler's bytes and the pdf.js library.
 *
 * Bytes come from the Tauri bridge (`tw_get_tiddler`), so the base64 `text` of a large PDF never
 * enters `$tw.wiki`. Without the bridge (a published or plain-browser wiki) it falls back to the
 * tiddler text in the store. pdf.js is a separate `library` module required on first use, so wiki
 * boot does not pay for it; its worker ships as a text tiddler and runs from a blob URL.
 */
import type * as PdfJs from "pdfjs-dist/legacy/build/pdf.mjs";

export const PDFJS_MODULE_TITLE = "$:/plugins/tiddly-app-pdf/pdfjs.js";
export const PDFJS_WORKER_TITLE = "$:/plugins/tiddly-app-pdf/pdf.worker.js";

export type PdfBridge = { tw_get_tiddler(title: string): Promise<Record<string, unknown>> };
export type TextWiki = { getTiddlerText(title: string, fallback?: string): string | null | undefined };

export const base64ToBytes = (base64: string): Uint8Array => {
  const binary = atob(base64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

export const loadPdfBytes = async (
  title: string,
  bridge: PdfBridge | undefined,
  wiki: TextWiki,
): Promise<Uint8Array> => {
  const text = bridge
    ? String((await bridge.tw_get_tiddler(title)).text ?? "")
    : (wiki.getTiddlerText(title, "") ?? "");
  if (!text) throw new Error(`"${title}" has no PDF data`);
  return base64ToBytes(text);
};

export const findBridge = (win: Window): PdfBridge | undefined => {
  const lookup = (w: Window | null) =>
    (w as unknown as { __TW_TAURI_BRIDGE__?: PdfBridge } | null)?.__TW_TAURI_BRIDGE__;
  try {
    return lookup(win) ?? lookup(win.parent);
  } catch {
    return lookup(win);
  }
};

/** Pass `worker` to `getDocument`. A document that finds the worker by itself destroys it on close, for every open PDF. */
export type LoadedPdfjs = { pdfjs: typeof PdfJs; worker?: PdfJs.PDFWorker };

let pdfjsPromise: Promise<LoadedPdfjs> | null = null;

/** Resolves true once the worker posts its first message, false if it errors or stays silent. */
const workerStarts = (worker: Worker, timeoutMs = 4000): Promise<boolean> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    const done = (ok: boolean) => () => {
      clearTimeout(timer);
      resolve(ok);
    };
    worker.addEventListener("message", done(true), { once: true });
    worker.addEventListener("error", done(false), { once: true });
  });

/**
 * Requires pdf.js once and gives it the bundled worker. Where a blob-URL Worker cannot start
 * (some webviews, `file://` pages), the worker code runs on the main thread instead (pdf.js
 * "fake worker"): slower to parse, but the PDF still opens.
 */
export const getPdfjs = (require: (title: string) => unknown, wiki: TextWiki): Promise<LoadedPdfjs> => {
  pdfjsPromise ??= (async () => {
    const pdfjs = require(PDFJS_MODULE_TITLE) as typeof PdfJs;
    const source = wiki.getTiddlerText(PDFJS_WORKER_TITLE, "") ?? "";
    let worker: Worker | null = null;
    try {
      worker = new Worker(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));
    } catch {
      worker = null;
    }
    if (worker && (await workerStarts(worker))) {
      return { pdfjs, worker: new pdfjs.PDFWorker({ port: worker as unknown as null }) };
    }
    worker?.terminate();
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = new Function(`${source};return pdfjsWorker;`)();
    return { pdfjs };
  })();
  return pdfjsPromise;
};
