/** The pdf.js side of annotation write-back: page geometry for specs, and hiding what was written. */
import type { Annotation } from "./pdf-core";
import { type AnnotSpec, isTiddlyWritten, toAnnotSpec } from "./writeback-core";

type GeometryPage = {
  getViewport(params: { scale: number }): {
    width: number;
    height: number;
    convertToPdfPoint(x: number, y: number): number[];
  };
};

/** Specs for `annotations`, each mapped through its page's unrotated-scale viewport (handles rotation and crop offsets). */
export const buildSpecs = async (
  doc: { getPage(n: number): Promise<GeometryPage> },
  annotations: Annotation[],
): Promise<AnnotSpec[]> => {
  const viewports = new Map<number, ReturnType<GeometryPage["getViewport"]>>();
  const specs: AnnotSpec[] = [];
  for (const annotation of annotations) {
    let viewport = viewports.get(annotation.page);
    if (!viewport) {
      viewport = (await doc.getPage(annotation.page)).getViewport({ scale: 1 });
      viewports.set(annotation.page, viewport);
    }
    const { width, height } = viewport;
    const toPdf = (x: number, y: number) =>
      viewport.convertToPdfPoint(x * width, y * height).slice(0, 2) as [number, number];
    specs.push(toAnnotSpec(annotation, toPdf));
  }
  return specs;
};

/**
 * Hides, for this render only, the annotations this app wrote into the PDF: the viewer draws
 * them from the annotation tiddlers already. Pages must render with `AnnotationMode.ENABLE_STORAGE`.
 */
export const hideWrittenAnnotations = async (
  page: { getAnnotations(): Promise<{ id: string; titleObj?: { str?: string } }[]> },
  storage: { setValue(key: string, value: unknown): void },
): Promise<void> => {
  for (const annotation of await page.getAnnotations()) {
    if (isTiddlyWritten(annotation)) storage.setValue(annotation.id, { noView: true });
  }
};

/** Base64 of `bytes`, in chunks so a large PDF does not overflow `String.fromCharCode`'s arguments. */
export const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};
