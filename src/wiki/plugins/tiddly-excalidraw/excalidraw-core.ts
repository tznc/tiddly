/** Pure helpers for Excalidraw drawing tiddlers: scene and library (de)serialization, tiddler links. */

export const EXCALIDRAW_TYPE = "application/vnd.excalidraw+json";
export const LIBRARY_TITLE = "$:/config/tiddly-excalidraw/library";

type Json = Record<string, unknown>;

export type SceneElement = Json & { id: string; isDeleted?: boolean; fileId?: string | null; link?: string | null };
export type Scene = { elements: SceneElement[]; appState: Json; files: Record<string, Json> };
export type LibraryItem = Json & { id: string };

/** App-state keys that belong to the drawing; the rest (zoom, selection, theme…) are per-session. */
const PERSISTED_APP_STATE = ["viewBackgroundColor", "gridSize"] as const;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export const emptyScene = (): Scene => ({ elements: [], appState: {}, files: {} });

/** Reads a `.excalidraw` file body. Text that is not a scene reads as an empty scene. */
export const parseScene = (text: string): Scene => {
  const value = parseJson(text);
  if (!isObject(value) || !Array.isArray(value.elements)) return emptyScene();
  return {
    elements: value.elements as SceneElement[],
    appState: isObject(value.appState) ? value.appState : {},
    files: isObject(value.files) ? (value.files as Scene["files"]) : {},
  };
};

/** Element types Excalidraw loads. It drops any other, so a save carries those over from the file. */
const ELEMENT_TYPES = new Set(
  "selection rectangle diamond ellipse text arrow line freedraw image frame magicframe iframe embeddable".split(" "),
);

/**
 * Writes a scene in the `.excalidraw` file format, without deleted elements, session state or unused files.
 * `previous` is the text it replaces: keys and element types that this editor does not know stay.
 */
export const serializeScene = (scene: Scene, previous = ""): string => {
  const parsed = parseJson(previous);
  const kept = isObject(parsed) ? parsed : {};
  const unknown = parseScene(previous).elements.filter((element) => !ELEMENT_TYPES.has(String(element.type)));
  const live = scene.elements.filter((element) => !element.isDeleted);
  const elements = [...live, ...unknown.filter((old) => !scene.elements.some((element) => element.id === old.id))];
  const appState: Json = isObject(kept.appState) ? { ...kept.appState } : {};
  for (const key of PERSISTED_APP_STATE) if (key in scene.appState) appState[key] = scene.appState[key];
  const usedFiles = new Set(elements.map((element) => element.fileId).filter(Boolean));
  const files = Object.fromEntries(Object.entries(scene.files).filter(([id]) => usedFiles.has(id)));
  return JSON.stringify(
    { ...kept, type: "excalidraw", version: 2, source: "tiddly", elements, appState, files },
    null,
    2,
  );
};

/** `#Title` element links point at tiddlers; anything else is an external link. */
export const linkToTitle = (link: string | null | undefined): string | null => {
  if (!link?.startsWith("#") || link.length < 2) return null;
  const raw = link.slice(1);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

export const titleToLink = (title: string): string => `#${encodeURIComponent(title).replace(/%20/g, " ")}`;

export const newDrawingTitle = (exists: (title: string) => boolean): string => {
  let title = "Drawing";
  for (let n = 2; exists(title); n++) title = `Drawing ${n}`;
  return title;
};

/** The title for the user's own version of a drawing that changed elsewhere while open. */
export const copyTitle = (from: string, exists: (title: string) => boolean): string => {
  const base = `${from.replace(/ \(your copy(?: \d+)?\)$/, "")} (your copy`;
  let title = `${base})`;
  for (let n = 2; exists(title); n++) title = `${base} ${n})`;
  return title;
};

/** Reads the wiki's Excalidraw library, stored in the `.excalidrawlib` file format. */
export const parseLibrary = (text: string): LibraryItem[] => {
  const value = parseJson(text);
  return isObject(value) && Array.isArray(value.libraryItems) ? (value.libraryItems as LibraryItem[]) : [];
};

export const serializeLibrary = (items: readonly LibraryItem[]): string =>
  JSON.stringify({ type: "excalidrawlib", version: 2, source: "tiddly", libraryItems: items });

/**
 * Which scene text a widget shows. `attrText` comes from the parser (a transclusion), `liveText`
 * is the current tiddler's text when it is a drawing. Once the two match, the widget follows the
 * tiddler, so edits show up even when the transclusion is not re-parsed; otherwise it is read-only.
 */
export const resolveSource = (
  attrText: string | undefined,
  liveText: string | null,
  follows: boolean | undefined,
): { text: string; follows: boolean } => {
  if (attrText === undefined) return { text: liveText ?? "", follows: liveText !== null };
  const nowFollows = follows ?? (liveText !== null && attrText === liveText);
  return { text: nowFollows && liveText !== null ? liveText : attrText, follows: nowFollows };
};

/**
 * The text a tiddler is searched by. A drawing's text is scene JSON, so it is read as its
 * labels, frame names and linked tiddler titles (mirrors `indexable_text` in Rust).
 */
export const searchableText = (fields: Record<string, unknown>): string => {
  const text = String(fields.text ?? "");
  if (fields.type !== EXCALIDRAW_TYPE) return text;
  const parts: string[] = [];
  for (const element of parseScene(text).elements) {
    if (element.isDeleted) continue;
    const linked = linkToTitle(element.link);
    if (linked) parts.push(linked);
    const words = element.originalText || element.text || element.name;
    if (typeof words === "string" && words) parts.push(words);
  }
  return parts.join("\n");
};
