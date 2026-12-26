import { type Scene, serializeScene } from "./excalidraw-core";

export interface DrawingSessionOptions {
  read(): string;
  write(text: string): void;
}

/** What the user made of a scene: not the bookkeeping that moves on a load or an undo. */
const content = (scene: Scene): string =>
  JSON.stringify(JSON.parse(serializeScene(scene)), (key, value) =>
    key === "version" || key === "versionNonce" || key === "updated" || (key === "boundElements" && !value?.length)
      ? undefined
      : value,
  );

/** One open editor. It writes the drawing only on `save`, and only when the user changed it. */
export const createDrawingSession = ({ read, write }: DrawingSessionOptions) => {
  const original = read();
  let latest: Scene | null = null;
  let start: string | null = null;
  let written: string | null = null;

  const change = (scene: Scene): void => {
    latest = scene;
  };

  /** Call before each user input. The editor normalises a scene as it loads, so the start is taken here. */
  const touch = (): void => {
    if (latest) start ??= content(latest);
  };

  const changed = (): boolean => start !== null && latest !== null && content(latest) !== start;

  const save = (): void => {
    if (!latest || (written === null && !changed())) return;
    const text = serializeScene(latest);
    if (text === read()) return;
    write(text);
    written = text;
  };

  const discard = (): void => {
    latest = null;
    if (written !== null && read() === written) write(original);
  };

  /** A closing tab runs no other save. Asking to stay gives the syncer time to store this one. */
  const unload = (event: Event): void => {
    if (changed()) event.preventDefault();
    save();
  };

  return { change, touch, changed, save, discard, unload };
};
