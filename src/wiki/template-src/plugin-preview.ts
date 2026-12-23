/**
 * Runs inside a preview wiki (see `$:/plugins/tauri-shim/preview-preload`): opens the
 * requested tiddler, waits for it to render, rasterizes the page to PNG and posts the
 * result, with collected errors and visible text, to the shell.
 */
import { createContext, domToPng } from "modern-screenshot";

export interface PreviewState {
  id: number;
  open: string | null;
  errors: string[];
}

export interface PreviewResult {
  type: "tiddly:preview-result";
  id: number;
  png: string | null;
  errors: string[];
  text: string;
}

type PreviewWindow = Window & { __TIDDLY_PREVIEW__?: PreviewState; __TIDDLY_HOST__?: Window };
type PreviewTw = {
  Tiddler: new (fields: Record<string, unknown>) => unknown;
  wiki: { addTiddler: (tiddler: unknown) => void };
};
type Capture = (node: HTMLElement, options: { backgroundColor?: string }) => Promise<string>;

/** The library compares styles with those of an empty frame, which a sandbox cannot read. Given one
 * that never loads, it skips the comparison. */
const screenshot: Capture = async (node, options) => {
  const context = await createContext(node, options);
  if ("__TIDDLY_HOST__" in window) context.sandbox = document.createElement("iframe");
  return domToPng(context);
};

const RENDER_WAIT_MS = 1500;
const TEXT_LIMIT = 4000;

export const runPreview = async (
  win: PreviewWindow,
  tw: PreviewTw,
  capture: Capture = screenshot,
  wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
) => {
  const preview = win.__TIDDLY_PREVIEW__;
  if (!preview) return;
  // Wait for boot to finish (it sets the story itself), then open the tiddler and let it render.
  await wait(RENDER_WAIT_MS);
  if (preview.open) tw.wiki.addTiddler(new tw.Tiddler({ title: "$:/StoryList", list: [preview.open] }));
  await wait(RENDER_WAIT_MS);
  const body = win.document.body;
  let png: string | null = null;
  try {
    const dataUrl = await capture(body, { backgroundColor: win.getComputedStyle(body).backgroundColor });
    png = dataUrl.replace(/^data:image\/png;base64,/, "");
  } catch (error) {
    preview.errors.push(`Screenshot failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const result: PreviewResult = {
    type: "tiddly:preview-result",
    id: preview.id,
    png,
    errors: preview.errors.slice(0, 50),
    text: (body.innerText ?? "").slice(0, TEXT_LIMIT),
  };
  (win.__TIDDLY_HOST__ ?? win.parent).postMessage(result, "*");
};
