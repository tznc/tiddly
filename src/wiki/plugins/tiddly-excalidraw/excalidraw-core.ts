/** Pure helpers for Excalidraw drawing tiddlers: scene and library (de)serialization, tiddler links. */

export const EXCALIDRAW_TYPE = "application/vnd.excalidraw+json";
export const LIBRARY_TITLE = "$:/config/tiddly-excalidraw/library";

type Json = Record<string, unknown>;

export type SceneElement = Json & { id: string; isDeleted?: boolean; fileId?: string | null; link?: string | null };
export type Scene = { elements: SceneElement[]; appState: Json; files: Record<string, Json> };
export type LibraryItem = Json & { id: string };

/** App-state keys that belong to the drawing; the rest (zoom, selection, theme…) are per-session. */
const PERSISTED_APP_STATE = ["viewBackgroundColor", "gridSize", "gridStep", "gridModeEnabled"] as const;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
};

export const emptyScene = (): Scene => ({ elements: [], appState: {}, files: {} });

const LINEAR = ["line", "arrow", "draw", "freedraw"];
const isPoint = (point: unknown) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]);

/** The element as Excalidraw can load it, or null if it would make Excalidraw throw. */
const cleanElement = (element: unknown): SceneElement | null => {
  if (!isObject(element)) return null;
  if (element.type === "text" && typeof element.text !== "string") return null;
  if (LINEAR.includes(element.type as string) && !(Array.isArray(element.points) && element.points.every(isPoint)))
    return null;
  const bad = ["link", "name", "originalText"].filter(
    (key) => element[key] != null && typeof element[key] !== "string",
  );
  const clean = bad.length ? { ...element, ...Object.fromEntries(bad.map((key) => [key, null])) } : element;
  return clean as SceneElement;
};

const cleanElements = (elements: unknown[]) => elements.map(cleanElement).filter((element) => element !== null);

/**
 * Reads a `.excalidraw` file body, without the parts that are broken. Null if the text is not a
 * scene (conflict markers, a cut-off file): such a drawing must never be written over.
 */
export const readScene = (text: string): Scene | null => {
  if (!text.trim()) return emptyScene();
  const value = parseJson(text);
  if (!isObject(value) || !Array.isArray(value.elements)) return null;
  const files = Object.entries(isObject(value.files) ? value.files : {});
  return {
    elements: cleanElements(value.elements),
    appState: isObject(value.appState) ? value.appState : {},
    files: Object.fromEntries(
      files.filter(([, file]) => isObject(file) && typeof file.dataURL === "string"),
    ) as Scene["files"],
  };
};

/** `readScene`, with an empty scene for text that cannot be read. */
export const parseScene = (text: string): Scene => readScene(text) ?? emptyScene();

/** Element types Excalidraw loads. It drops any other, so a save carries those over from the file. */
const ELEMENT_TYPES = new Set(
  "selection rectangle diamond ellipse text arrow line freedraw image frame magicframe iframe embeddable".split(" "),
);

/**
 * Writes a scene in the `.excalidraw` file format, without deleted elements, session state or unused files.
 * `previous` is the text it replaces: unknown keys and element types stay. Throws if it cannot be read.
 */
export const serializeScene = (scene: Scene, previous = ""): string => {
  const parsed = parseJson(previous);
  const kept = isObject(parsed) ? parsed : {};
  const stored = readScene(previous);
  if (!stored) throw new Error("A drawing that cannot be read is not written over.");
  const unknown = stored.elements.filter((element) => !ELEMENT_TYPES.has(String(element.type)));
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

/** Excalidraw stores a double quote in a link as `&quot;`. */
const unquote = (link: string) => link.replace(/&quot;/g, '"');

/** `#Title` element links point at tiddlers; `linkTarget` reads the rest. */
export const linkToTitle = (link: string | null | undefined): string | null => {
  if (typeof link !== "string" || !link.startsWith("#") || link.length < 2) return null;
  const raw = unquote(link.slice(1));
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

/** What a link opens: a note (`#Title`, or a note's title) or a web or mail address. Null for anything else. */
export const linkTarget = (
  link: string | null | undefined,
  isNote: (title: string) => boolean,
): { title: string } | { url: string } | null => {
  const title = linkToTitle(link);
  if (title) return { title };
  if (!link) return null;
  const text = unquote(link);
  if (isNote(text)) return { title: text };
  try {
    const url = new URL(text);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? { url: url.href } : null;
  } catch {
    // No scheme: Excalidraw does not read `google.com` as a web address either.
    return null;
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

const libraryEntries = (text: string): unknown[] => {
  const value = parseJson(text);
  return isObject(value) && Array.isArray(value.libraryItems) ? value.libraryItems : [];
};

const cleanItem = (item: unknown): LibraryItem | null => {
  if (!isObject(item) || !Array.isArray(item.elements)) return null;
  const elements = cleanElements(item.elements);
  return elements.length ? ({ ...item, elements } as unknown as LibraryItem) : null;
};

/** Reads the wiki's Excalidraw library, stored in the `.excalidrawlib` file format. */
export const parseLibrary = (text: string): LibraryItem[] =>
  libraryEntries(text)
    .map(cleanItem)
    .filter((item) => item !== null);

/** `previous` is the stored library: the items that could not be read from it stay in the file. */
export const serializeLibrary = (items: readonly LibraryItem[], previous = ""): string => {
  const unread = libraryEntries(previous).filter((item) => !cleanItem(item));
  return JSON.stringify({ type: "excalidrawlib", version: 2, source: "tiddly", libraryItems: [...items, ...unread] });
};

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
