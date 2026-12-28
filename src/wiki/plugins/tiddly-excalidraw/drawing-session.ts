import {
  copyTitle,
  EXCALIDRAW_TYPE,
  readScene,
  type Scene,
  type SceneElement,
  serializeScene,
} from "./excalidraw-core";

type Fields = Record<string, unknown>;

export interface DrawingSessionOptions {
  title: string;
  read(title: string): Fields | undefined;
  write(fields: Fields): void;
  /** Puts `text` in the editor, whose next scene is then the new baseline. */
  load(text: string): void;
  /** The unsaved drawing went to `copy`, because `title` changed elsewhere. */
  onCopy(title: string, copy: string): void;
  delayMs: number;
}

/**
 * The scene as far as it holds work. Excalidraw changes more by itself: it bumps versions, turns a
 * `boundElements` of null into [], and adds an empty text element for as long as a text box is open.
 */
const work = (scene: Scene): string => {
  const empty = new Set(scene.elements.filter((el) => el.type === "text" && el.text === "").map((el) => el.id));
  const elements = scene.elements
    .filter((el) => !empty.has(el.id))
    .map(({ version: _v, versionNonce: _n, updated: _u, boundElements, ...element }) => {
      const bound = (boundElements as { id: string }[] | null | undefined)?.filter(({ id }) => !empty.has(id));
      return { ...(element as SceneElement), boundElements: bound?.length ? bound : null };
    });
  return serializeScene({ ...scene, elements });
};

/**
 * Debounced autosave for one open editor. It writes only when the drawing differs from what the
 * editor first showed, and never over a text that it did not read or write itself.
 */
export const createDrawingSession = ({ title, read, write, load, onCopy, delayMs }: DrawingSessionOptions) => {
  let current = title;
  let fields: Fields = { ...read(title) };
  let known = String(fields.text ?? "");
  // The editor completes what it loads, so its own first scene is what "no change" looks like.
  let baseline: string | null = null;
  let pending: Scene | null = null;
  // A remount under an open text box makes Excalidraw throw, and drops a half-typed link.
  // A new version waits until both are closed.
  let typing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const unsaved = () => pending !== null && work(pending) !== baseline;

  const save = (scene: Scene): void => {
    known = serializeScene(scene, known);
    baseline = work(scene);
    fields = { ...fields, title: current, type: EXCALIDRAW_TYPE, text: known };
    write(fields);
  };

  /** Takes in what happened to the tiddler since the last read or write. */
  const sync = (changes: Record<string, unknown> = {}): void => {
    let stored = read(current);
    if (!stored) {
      const renamed = Object.keys(changes).find((name) => {
        const other = (changes[name] as { deleted?: boolean }).deleted ? undefined : read(name);
        return other?.type === EXCALIDRAW_TYPE && other.text === known && other["draft.of"] === undefined;
      });
      // Deleted: the next change to the drawing writes it back from `fields`.
      if (!renamed) return;
      current = renamed;
      stored = read(renamed) as Fields;
    }
    const isDrawing = stored.type === EXCALIDRAW_TYPE;
    // A file cut to nothing holds nothing to lose: the editor keeps its scene, and the next change writes it.
    if (isDrawing && (stored.text === known || !String(stored.text ?? "").trim())) {
      fields = stored;
    } else if (pending && unsaved()) {
      const from = current;
      current = copyTitle(from, (name) => read(name) !== undefined);
      delete (fields = { ...fields }).created;
      save(pending);
      pending = null;
      onCopy(from, current);
    } else if (isDrawing && !typing && readScene(String(stored.text ?? ""))) {
      // Text that cannot be read stays out of the editor, which keeps the last good version.
      fields = stored;
      known = String(stored.text ?? "");
      baseline = null;
      pending = null;
      load(known);
    }
  };

  const flush = (): void => {
    clearTimeout(timer);
    if (!pending) return;
    sync();
    if (pending && unsaved()) save(pending);
    pending = null;
  };

  const change = (scene: Scene): void => {
    const { editingTextElement, showHyperlinkPopup } = scene.appState;
    typing = Boolean(editingTextElement) || showHyperlinkPopup === "editor";
    if (baseline === null) {
      baseline = work(scene);
      return;
    }
    pending = scene;
    clearTimeout(timer);
    timer = setTimeout(flush, delayMs);
  };

  return { change, flush, sync, title: () => current };
};
