/**
 * Drawings, picture notes and other files in documents. TiddlyWiki renders here without a browser DOM, so
 * the live `<$excalidraw>` preview cannot run: a picture widget takes its place while the document is built.
 * TiddlyWiki's image and transclude widgets are replaced too, so that `[img[…]]` and `{{…}}` in a line
 * write the same.
 */
import type { DocRequest } from "../../../lib/api";
import type * as EditorLib from "../tiddly-excalidraw/editor-lib";
import { EXCALIDRAW_TYPE, readScene } from "../tiddly-excalidraw/excalidraw-core";
import type { TwWidget, TwWidgetClass } from "../lib/tw-widget";
import { buildDocRequest, type DocWiki } from "./assemble";
import { withGuardedWidgets } from "./widget-guard";

declare const $tw: {
  wiki: DocWiki;
  modules: { execute(title: string): unknown };
  rootWidget?: { constructor: unknown; widgetClasses: Record<string, unknown> };
};

/** An image for the document: a data URI and its size on the page in CSS pixels. */
export type Picture = { src: string; width: number; height?: number };
/** Takes a drawing's scene, or the data URI of a picture note. */
export type DrawPicture = (source: string) => Promise<Picture>;

/** The most of a page that a picture takes, in CSS pixels. The PNG has twice as many. */
const MAX_WIDTH = 560;
const MAX_HEIGHT = 800;
/** Word clips a picture that is wider than its table cell: this fits one of two columns. */
const CELL_WIDTH = 240;
const LIB_TITLE = "$:/plugins/tiddly-app-excalidraw/editor.js";

const dataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** The kinds that go into every document as they are. */
const AS_IS = /^data:image\/(png|gif|svg\+xml)[;,]/;

/**
 * A picture note at a width that fits the page. The kinds in `keep` go in as they are. A JPEG is redrawn,
 * because PDF and Word ignore its rotation tag, and other kinds, such as WebP, become PNG.
 */
export const fitPicture = async (src: string, keep = AS_IS): Promise<Picture> => {
  const image = new Image();
  image.src = src;
  await image.decode();
  const { naturalWidth: w, naturalHeight: h } = image;
  const fit = Math.min(1, MAX_WIDTH / w, MAX_HEIGHT / h);
  const width = Math.round(w * fit) || MAX_WIDTH;
  const height = Math.round(h * fit);
  if (keep.test(src)) return { src, width, height };
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * Math.min(1, 2 * fit));
  canvas.height = Math.round(h * Math.min(1, 2 * fit));
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  const type = /^data:image\/jpe?g/.test(src) ? "image/jpeg" : "image/png";
  return { src: canvas.toDataURL(type, 0.92), width, height };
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

type Shown = { source: string | null; name: string; link?: string };

/** What the document shows for a note: the source of its picture, if it has one, and the words for it. */
const shown = (title: string, sceneText: () => string): Shown => {
  const fields = $tw.wiki.getTiddler(title)?.fields;
  const type = String(fields?.type ?? "");
  if (type.startsWith("image/")) {
    const text = String(fields?.text ?? "");
    const svg = type === "image/svg+xml" && text.trimStart().startsWith("<");
    const data = svg ? `,${encodeURIComponent(text)}` : `;base64,${text}`;
    // A picture that is only an address has no text. An export fetches nothing, so it links a web address.
    const address = String(fields?._canonical_uri ?? "");
    const link = !text && /^https?:\/\//i.test(address) ? address : undefined;
    return { source: text ? `data:${type}${data}` : null, name: `Picture: ${title}`, link };
  }
  if ($tw.wiki.isBinaryTiddler?.(title)) return { source: null, name: `File: ${title}` };
  return { source: sceneText(), name: `Drawing: ${title}` };
};

const isFileNote = (title: string): boolean =>
  String($tw.wiki.getTiddler(title)?.fields.type).startsWith("image/") || !!$tw.wiki.isBinaryTiddler?.(title);

/**
 * The size of a picture on the page. A width or height that the author set stays where it fits: the page, or
 * the table cell. A percentage is of the page, so a cell does not take one.
 */
const size = (
  { width, height }: Picture,
  cell: boolean,
  asked: { width?: string; height?: string },
): { width: string; height?: string } => {
  const limit = cell ? CELL_WIDTH : MAX_WIDTH;
  const ratio = height ? width / height : 0;
  const pixels = (value = ""): number => Number(/^(\d+(?:\.\d+)?)(?:px)?$/.exec(value.trim())?.[1]) || 0;
  const fitsHeight = pixels(asked.height) > 0 && pixels(asked.height) <= MAX_HEIGHT;
  const percent = /^(\d+(?:\.\d+)?)%$/.exec(asked.width?.trim() ?? "")?.[1];
  if (percent && Number(percent) <= 100 && !cell) return { width: asked.width! };
  const set = pixels(asked.width);
  if (set && set <= limit && (!ratio || set / ratio <= MAX_HEIGHT)) {
    return { width: asked.width!, height: fitsHeight ? asked.height : undefined };
  }
  const scaled = !asked.width && fitsHeight ? Math.round(pixels(asked.height) * ratio) : 0;
  return { width: String(scaled && scaled <= limit ? scaled : Math.min(width, limit)) };
};

/** Writes the picture, or else its name, as a link where the picture is only an address. */
const write = (
  widget: TwWidget & { document: Document },
  parent: Element,
  nextSibling: Element | null,
  { name, link }: Shown,
  found: Picture | undefined,
  asked: { width?: string; height?: string; alt?: string; title?: string } = {},
): void => {
  const node = widget.document.createElement(found ? "img" : link ? "a" : "span");
  if (found) {
    const { width, height } = size(found, inCell(parent as Ancestor), asked);
    node.setAttribute("src", found.src);
    node.setAttribute("width", width);
    if (height) node.setAttribute("height", height);
    node.setAttribute("alt", asked.alt || name);
    if (asked.title) node.setAttribute("title", asked.title);
  } else {
    if (link) node.setAttribute("href", link);
    node.textContent = name;
  }
  parent.insertBefore(node, nextSibling);
  widget.domNodes.push(node);
};

/** Runs `build` with the widgets that show notes writing their pictures, or else their names. */
const withPictureWidgets = <T>(picture: (source: string) => Picture | undefined, build: () => T): T => {
  const root = $tw.rootWidget;
  if (!root) return build();
  const Base = root.constructor as TwWidgetClass;
  const classes = root.widgetClasses;
  const live = { ...classes } as Record<string, TwWidgetClass | undefined>;
  const Image = live.image ?? Base;
  const Transclude = live.transclude ?? Base;
  const found = (source: string | null): Picture | undefined => (source === null ? undefined : picture(source));

  class PictureWidget extends Base {
    declare document: Document;
    render(parent: Element, nextSibling: Element | null): void {
      this.parentDomNode = parent;
      this.computeAttributes();
      const title = this.getAttribute("tiddler", this.getVariable("currentTiddler"));
      const note = shown(title, () => this.getAttribute("text", String($tw.wiki.getTiddler(title)?.fields.text ?? "")));
      write(this, parent, nextSibling, note, found(note.source));
    }
  }
  class ImagePicture extends Image {
    declare document: Document;
    render(parent: Element, nextSibling: Element | null): void {
      this.parentDomNode = parent;
      this.computeAttributes();
      const source = this.getAttribute("source");
      const data = source.startsWith("data:image/");
      // A drawing is no image to TiddlyWiki, which would leave the address empty: LaTeX cannot compile that.
      const fields = $tw.wiki.getTiddler(source)?.fields;
      const drawing = fields?.type === EXCALIDRAW_TYPE;
      if (!data && !drawing && !isFileNote(source)) return super.render(parent, nextSibling);
      const note = data ? { source, name: "Picture" } : shown(source, () => String(fields?.text ?? ""));
      write(this, parent, nextSibling, note, found(note.source), {
        width: this.getAttribute("width"),
        height: this.getAttribute("height"),
        alt: this.getAttribute("alt"),
        title: this.getAttribute("tooltip"),
      });
    }
  }
  /** `{{Photo}}` in a line would write the file through TiddlyWiki's parser for it, PDF and audio as base64. */
  class FileTransclude extends Transclude {
    declare document: Document;
    render(parent: Element, nextSibling: Element | null): void {
      this.parentDomNode = parent;
      this.computeAttributes();
      const title = this.getAttribute("$tiddler", this.getAttribute("tiddler", this.getVariable("currentTiddler")));
      const whole =
        this.getAttribute("$variable", "") === "" &&
        this.getAttribute("$field", this.getAttribute("field", "text")) === "text" &&
        this.getAttribute("$index", this.getAttribute("index", "")) === "";
      if (!whole || !isFileNote(title)) return super.render(parent, nextSibling);
      const note = shown(title, () => "");
      write(this, parent, nextSibling, note, found(note.source));
    }
  }
  const own = { excalidraw: PictureWidget, image: ImagePicture, transclude: FileTransclude };
  Object.assign(classes, own);
  try {
    return withGuardedWidgets(root, build);
  } finally {
    for (const name of Object.keys(own)) {
      if (live[name]) classes[name] = live[name];
      else delete classes[name];
    }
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
  const pictures = new Map<string, Picture>();
  // A Markdown or Org picture of another kind is redrawn like a picture note.
  const redraw = (src: string): string => {
    if (!AS_IS.test(src)) scenes.add(src);
    return pictures.get(src)?.src ?? src;
  };
  const named = withPictureWidgets(
    (scene) => void scenes.add(scene),
    () => buildDocRequest(wiki, title, redraw),
  );
  if (!draw || scenes.size === 0) return named;
  for (const scene of scenes) {
    try {
      const picture = await draw(scene);
      pictures.set(scene, picture);
      // TiddlyWiki draws some Markdown tables, whose pictures are redrawn by then.
      pictures.set(picture.src, picture);
    } catch (error) {
      console.warn("[tiddly-docs] picture named instead of drawn:", error);
    }
  }
  return withPictureWidgets(
    (scene) => pictures.get(scene),
    () => buildDocRequest(wiki, title, redraw),
  );
};

/** pdflatex reads PNG and JPEG alone, and ignores a JPEG's rotation tag. */
const redrawn = async (src: string): Promise<string> => (await fitPicture(src, /^data:image\/png/)).src;

/**
 * The request with every other picture redrawn. Rust then writes each picture to a file, or its words
 * where the data is still of another kind.
 */
export const redrawForLatex = async (request: DocRequest, redraw = redrawn): Promise<DocRequest> => {
  const pictures = new Map<string, string>();
  const sections = [];
  for (const section of request.sections) {
    // The pictures of a LaTeX note stay as its author wrote them.
    if (section.format === "latex") {
      sections.push(section);
      continue;
    }
    // In HTML the address ends at its quote; Markdown addresses have their brackets encoded.
    const address = section.format === "html" ? /data:image\/(?!png)[^"\s<>]+/g : /data:image\/(?!png)[^()"\s<>]+/g;
    for (const [src] of section.source.matchAll(address)) {
      if (pictures.has(src)) continue;
      try {
        pictures.set(src, await redraw(src));
      } catch (error) {
        console.warn("[tiddly-docs] picture left out of the LaTeX files:", error);
        pictures.set(src, src);
      }
    }
    sections.push({ ...section, source: section.source.replace(address, (src) => pictures.get(src)!) });
  }
  return { ...request, sections };
};
