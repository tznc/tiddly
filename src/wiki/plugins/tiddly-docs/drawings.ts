/**
 * Drawings in documents. TiddlyWiki renders here without a browser DOM, so the live
 * `<$excalidraw>` preview cannot run: a picture widget takes its place while the document is built.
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

/** A drawing as an image for the document: a PNG data URI and its width on the page in CSS pixels. */
export type Picture = { src: string; width: number };
export type DrawPicture = (sceneText: string) => Promise<Picture>;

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

/** Draws with the editor library, which loads on the first drawing. Throws while the plugin is disabled. */
export const drawPicture: DrawPicture = async (sceneText) => {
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

/** Runs `build` with `<$excalidraw>` writing the picture of its drawing, or else the drawing's name. */
const withPictureWidget = <T>(picture: (sceneText: string) => Picture | undefined, build: () => T): T => {
  const root = $tw.rootWidget;
  if (!root) return build();
  const Base = root.constructor as TwWidgetClass;
  class PictureWidget extends Base {
    declare document: Document;
    render(parent: Element, nextSibling: Element | null): void {
      this.parentDomNode = parent;
      this.computeAttributes();
      const title = this.getAttribute("tiddler", this.getVariable("currentTiddler"));
      const found = picture(this.getAttribute("text", String($tw.wiki.getTiddler(title)?.fields.text ?? "")));
      const node = this.document.createElement(found ? "img" : "span");
      if (found) {
        node.setAttribute("src", found.src);
        node.setAttribute(
          "width",
          String(inCell(parent as Ancestor) ? Math.min(found.width, CELL_WIDTH) : found.width),
        );
        node.setAttribute("alt", `Drawing: ${title}`);
      } else {
        node.textContent = `Drawing: ${title}`;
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
 * `buildDocRequest` with drawings as pictures. A first build finds the scenes, which are then
 * drawn. Without `draw`, or where it fails, a drawing is only named.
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
      console.warn("[tiddly-docs] drawing named instead of drawn:", error);
    }
  }
  return withPictureWidget(
    (scene) => pictures.get(scene),
    () => buildDocRequest(wiki, title),
  );
};
