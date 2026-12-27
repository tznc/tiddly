/** "Export PNG / SVG" from the drawing editor. */
import type { Scene } from "./excalidraw-core";

export type ExportFormat = "png" | "svg";

export interface ExportDrawingOptions {
  title: string;
  format: ExportFormat;
  scene: Scene;
  renderers: { png(scene: Scene): Promise<Blob>; svg(scene: Scene): Promise<SVGSVGElement> };
  /** The app's native Save dialog (`save_drawing_export`); absent outside the app. */
  save?: (fileName: string, format: ExportFormat, dataBase64: string) => Promise<string | null>;
  /** Browser fallback: `<a download>`, which the Tauri webview ignores. */
  download?: (blob: Blob, fileName: string) => void;
}

const toBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(",") + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Renders the scene and saves it; resolves to the saved path, or null if cancelled or downloaded. */
export const exportDrawing = async ({ title, format, scene, renderers, save, download }: ExportDrawingOptions) => {
  const blob =
    format === "png"
      ? await renderers.png(scene)
      : // Not `outerHTML`: it writes HTML, such as `&nbsp;`, and then the file does not open.
        new Blob([new XMLSerializer().serializeToString(await renderers.svg(scene))], { type: "image/svg+xml" });
  if (save) return save(title, format, await toBase64(blob));
  download?.(blob, `${title}.${format}`);
  return null;
};

export const browserDownload = (doc: Document) => (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(doc.createElement("a"), { href: url, download: fileName });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
