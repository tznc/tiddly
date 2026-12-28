/**
 * Drawings, picture notes and other files in documents. TiddlyWiki renders here without a browser DOM, so
 * the live `<$excalidraw>` preview cannot run: a picture widget takes its place while the document is built.
 */
import type { DocRequest } from "../../../lib/api";
import type * as EditorLib from "../tiddly-excalidraw/editor-lib";
import { readScene } from "../tiddly-excalidraw/excalidraw-core";
import type { TwWidgetClass } from "../lib/tw-widget";
import { buildDocRequest, type DocWiki } from "./assemble";
import { withGuardedWidgets } from "./widget-guard";

declare const $tw: {
  wiki: DocWiki;
  modules: { execute(title: string): unknown };
  rootWidget?: { constructor: unknown; widgetClasses: Record<string, unknown> };
};

/** An image for the document: a data URI and its width on the page in CSS pixels. */
export type Picture = { src: string; width: number };
/** Takes a drawing's scene, or the data URI of a picture note. */
export type DrawPicture = (source: string) => Promise<Picture>;

/** The most of a page that a picture takes, in CSS pixels. The PNG has twice as many. */
const MAX_WIDTH = 560;
const MAX_HEIGHT = 800;
/** Word clips a picture that is wider than its table cell: this fits one of two columns. */
const CELL_WIDTH = 240;
const LIB_TITLE = "$:/plugins/tiddly-excalidraw/editor.js";

const dataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/**
 * A picture note at a width that fits the page. PNG, GIF and SVG files go in as they are. A JPEG is redrawn,
 * because PDF and Word ignore its rotation tag, and other kinds, such as WebP, become PNG.
 */
const fitPicture = async (src: string): Promise<Picture> => {
  const image = new Image();
  image.src = src;
  await image.decode();
  const { naturalWidth: w, naturalHeight: h } = image;
  const fit = Math.min(1, MAX_WIDTH / w, MAX_HEIGHT / h);
  const width = Math.round(w * fit) || MAX_WIDTH;
  if (/^data:image\/(png|gif|svg\+xml)[;,]/.test(src)) return { src, width };
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * Math.min(1, 2 * fit));
  canvas.height = Math.round(h * Math.min(1, 2 * fit));
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { src: canvas.toDataURL(/^data:image\/jpe?g/.test(src) ? "image/jpeg" : "image/png", 0.92), width };
};

/**
 * Draws with the editor library, which loads on the first drawing. Throws while the plugin is disabled.
 * The data URI of a picture note needs no library.
 */
export const drawPicture: DrawPicture = async (sceneText) => {
  if (sceneText.startsWith("data:")) return fitPicture(sceneText);
  if (!$tw.wiki.getTiddler(LIB_TITLE)) throw new Error("the drawings plugin is disabled");
  const lib = $tw.modules.execute(LIB_TITLE) as typeof EditorLib;
  const scene = readScene(sceneText);
  if (!scene?.elements.some((element) => !element.isDeleted)) throw new Error("there is nothing to draw");
  let width = 0;
  const png = await lib.renderPng(scene, false, (w, h) => {
    const scale = Math.min(2, (2 * MAX_WIDTH) / w, (2 * MAX_HEIGHT) / h);
    width = Math.round((w * scale) / 2);
    return scale;
  });
  return { src: await dataUrl(png), width };
};

type Ancestor = { tag?: string; parentNode?: Ancestor | null } | null | undefined;

const inCell = (node: Ancestor): boolean =>
  !!node && (node.tag === "td" || node.tag === "th" || inCell(node.parentNode));

/** What the widget shows for a note: the source of its picture, if it has one, and the words for it. */
const shown = (title: string, sceneText: () => string): { source: string | null; name: string } => {
  const fields = $tw.wiki.getTiddler(title)?.fields;
  const type = String(fields?.type ?? "");
  if (type.startsWith("image/")) {
    const text = String(fields?.text ?? "");
    const svg = type === "image/svg+xml" && text.trimStart().startsWith("<");
    const data = svg ? `,${encodeURIComponent(text)}` : `;base64,${text}`;
    // A picture that is only an address has no text: the exporter cannot fetch it.
    return { source: text ? `data:${type}${data}` : null, name: `Picture: ${title}` };
  }
  if ($tw.wiki.isBinaryTiddler?.(title)) return { source: null, name: `File: ${title}` };
  return { source: sceneText(), name: `Drawing: ${title}` };
};

/** Runs `build` with `<$excalidraw>` writing the picture of its note, or else its name. */
const withPictureWidget = <T>(picture: (source: string) => Picture | undefined, build: () => T): T => {
  const root = $tw.rootWidget;
  if (!root) return build();
  const Base = root.constructor as TwWidgetClass;
  class PictureWidget extends Base {
    declare document: Document;
    render(parent: Element, nextSibling: Element | null): void {
      this.parentDomNode = parent;
      this.computeAttributes();
      const title = this.getAttribute("tiddler", this.getVariable("currentTiddler"));
      const { source, name } = shown(title, () =>
        this.getAttribute("text", String($tw.wiki.getTiddler(title)?.fields.text ?? "")),
      );
      const found = source === null ? undefined : picture(source);
      const node = this.document.createElement(found ? "img" : "span");
      if (found) {
        node.setAttribute("src", found.src);
        node.setAttribute(
          "width",
          String(inCell(parent as Ancestor) ? Math.min(found.width, CELL_WIDTH) : found.width),
        );
        node.setAttribute("alt", name);
      } else {
        node.textContent = name;
      }
      parent.insertBefore(node, nextSibling);
      this.domNodes.push(node);
    }
  }
  const classes = root.widgetClasses;
  const live = classes.excalidraw;
  classes.excalidraw = PictureWidget;
  try {
    return withGuardedWidgets(root, build);
  } finally {
    if (live) classes.excalidraw = live;
    else delete classes.excalidraw;
  }
};

/**
 * `buildDocRequest` with drawings and picture notes as pictures. A first build finds their sources, which are
 * then drawn. Without `draw`, or where it fails, they are only named.
 */
export const requestWithDrawings = async (
  wiki: DocWiki,
  title: string,
  draw: DrawPicture | null,
): Promise<DocRequest> => {
  const scenes = new Set<string>();
  const named = withPictureWidget(
    (scene) => void scenes.add(scene),
    () => buildDocRequest(wiki, title),
  );
  if (!draw || scenes.size === 0) return named;
  const pictures = new Map<string, Picture>();
  for (const scene of scenes) {
    try {
      pictures.set(scene, await draw(scene));
    } catch (error) {
      console.warn("[tiddly-docs] picture named instead of drawn:", error);
    }
  }
  return withPictureWidget(
    (scene) => pictures.get(scene),
    () => buildDocRequest(wiki, title),
  );
};
