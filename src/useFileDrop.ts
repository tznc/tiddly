import { useEffect, useRef, useState } from "react";

/** The plugin workshop takes every file dropped on it, `.json` too, for the plugin that is open there. */
const isOnWorkshop = ({ target }: DragEvent) => !!(target as Partial<Element> | null)?.closest?.(".tiddly-workshop");

const hasFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes("Files") && !isOnWorkshop(event);

/** The browser gives no name before the drop, and no type for `.tid`. */
const mayHoldTiddlers = (event: DragEvent) =>
  Array.from(event.dataTransfer?.items ?? []).some(({ type }) => type === "" || type === "application/json");

/**
 * Takes the `.tid` and `.json` files dropped on the web app: on the page or on the wiki in its
 * frame, which gets its own events. Other files go on to the wiki. The desktop app has a native
 * drop event instead. Returns whether the user is dragging such a file over the app.
 */
export const useFileDrop = (wikiDocument: Document | null | undefined, onDrop: (files: File[]) => void) => {
  const [dragging, setDragging] = useState(false);
  const drop = useRef(onDrop);
  drop.current = onDrop;

  useEffect(() => {
    if (import.meta.env.MODE !== "web") return;
    let timer: number | undefined;
    const stop = () => {
      window.clearTimeout(timer);
      setDragging(false);
    };
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      // Without this the browser leaves the app to open the file.
      event.preventDefault();
      if (!mayHoldTiddlers(event)) return;
      window.clearTimeout(timer);
      // While the user drags, `dragover` keeps firing, at least every 350 ms.
      timer = window.setTimeout(stop, 500);
      setDragging(true);
    };
    const onDropped = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      stop();
      event.preventDefault();
      const files = Array.from(event.dataTransfer?.files ?? []).filter(({ name }) => /\.(tid|json)$/i.test(name));
      if (files.length === 0) return;
      event.stopPropagation();
      drop.current(files);
    };
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    for (const target of [document, wikiDocument]) {
      target?.addEventListener("dragover", onDragOver, options);
      target?.addEventListener("drop", onDropped, options);
    }
    return () => {
      window.clearTimeout(timer);
      listeners.abort();
    };
  }, [wikiDocument]);

  return dragging;
};
