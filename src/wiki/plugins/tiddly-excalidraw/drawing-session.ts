import { parseScene, type Scene, serializeScene } from "./excalidraw-core";

export interface DrawingSessionOptions {
  read(): string;
  write(text: string): void;
  delayMs: number;
}

/** Debounced autosave for one open editor: writes only when the saved scene text would change. */
export const createDrawingSession = ({ read, write, delayMs }: DrawingSessionOptions) => {
  let pending: Scene | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (!pending) return;
    const text = serializeScene(pending);
    pending = null;
    if (text !== serializeScene(parseScene(read()))) write(text);
  };

  const change = (scene: Scene): void => {
    pending = scene;
    clearTimeout(timer);
    timer = setTimeout(flush, delayMs);
  };

  return { change, flush };
};
